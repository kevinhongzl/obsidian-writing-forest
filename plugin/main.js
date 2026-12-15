'use strict';
const { Plugin, MarkdownRenderChild, PluginSettingTab, Setting, TFile, Keymap, debounce } = require('obsidian');

const DEFAULTS = {
  exclude: [],            // folders or files that should not grow trees
  createdKey: 'created',  // frontmatter property holding the note's creation date
  updatedKey: 'updated',  // frontmatter property holding the note's last-updated date
  paper: true,            // light mode: paper background instead of the theme's own
  titleMode: 'custom',    // 'custom' | 'vault'
  titleText: '',          // custom title; empty falls back to DEFAULT_TITLE
};
const DEFAULT_TITLE = '寫作森林';
const PAPER = '#fffcf1';

// Geometry: 53 weekly columns of 15px cells with 4px gaps, after a 24px weekday label + 4px gap.
const WEEKS = 53;
const PITCH = 19;
const X0 = 28;
const W = X0 + WEEKS * PITCH - 4; // 1031
const DAY = 864e5;

const SEASON_ZH = ['春', '夏', '秋', '冬'];
const SEASON_EN = ['Spring', 'Summer', 'Autumn', 'Winter'];
const BG = { light: PAPER, night: '#262626' }; // replaced at render time with the actual background behind the forest

// Read the active theme's editor background as #rrggbb (dark mode follows the theme instead of a fixed colour).
function readThemeBg() {
  const probe = document.body.createDiv();
  probe.style.background = 'var(--background-primary)';
  const m = getComputedStyle(probe).backgroundColor.match(/\d+(\.\d+)?/g);
  probe.remove();
  if (!m || m.length < 3) return null;
  return '#' + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('');
}
const GLOW = { light: '#e9b136', night: '#f6d77c' };
const PAL = {
  ever: ['#3f7a3a', '#2f6630', '#4f8a43', '#36704a'],
  spring: ['#6fa65a', '#7fb466', '#5d9a52', '#86b86e'],
  blossom: ['#e7a3b4', '#f0bccb', '#dd8fa4', '#eab0c0'],
  summer: ['#3f7a3a', '#4b8640', '#2f6a35', '#5a9147'],
  autumn: ['#c8692e', '#d9923a', '#b8482f', '#e0b04a'],
  winterPine: ['#2f5a3c', '#27503a', '#386545', '#2b5542'],
  bare: ['#7d6549', '#6f5a43', '#8a7256', '#75604a'],
};
// Grid colour ramps per season (level 0..4)
const RAMP = [
  ['#efe2df', '#f6d3da', '#eeaabb', '#dc7f98', '#b9516f'],
  ['#e3e1cc', '#c4daa6', '#8fbb72', '#5a9147', '#2f6630'],
  ['#ece0c9', '#f0d3a0', '#e3ad5f', '#d17f37', '#a8482a'],
  ['#e5e6e2', '#d3dde2', '#adc0cb', '#8aa3b2', '#5b7a8c'],
];
// Falling particles per season: petals, none, leaves, snow
const PART = [
  { n: 22, color: ['#f2bfcb', '#ead0d6', '#f7d9df'], w: 6, h: 4, radius: '60% 0 60% 0', dur: 9 },
  { n: 0 },
  { n: 20, color: ['#c8692e', '#d9923a', '#b8482f', '#e0b04a'], w: 7, h: 5, radius: '0 70% 0 70%', dur: 8 },
  { n: 46, color: ['#ffffff', '#f3f1ea'], w: 4, h: 4, radius: '50%', dur: 10 },
];
const SNOW_LIGHT = ['#c5d3de', '#d6e0e8', '#b7c7d4'];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// A frontmatter date value -> 'YYYY-MM-DD', or null. Accepts '2026-03-12', '2026-03-12T19:39', Date objects.
function toDayKey(v) {
  if (v instanceof Date && !isNaN(v)) return dayKey(v);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v.trim())) return v.trim().slice(0, 10);
  return null;
}
const md = (k) => `${+k.slice(5, 7)}/${+k.slice(8, 10)}`;
const level = (n) => (n === 0 ? 0 : n === 1 ? 1 : n === 2 ? 2 : n <= 4 ? 3 : 4);
const hashOf = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const seasonOf = (m) => (m >= 3 && m <= 5 ? 0 : m >= 6 && m <= 8 ? 1 : m >= 9 && m <= 11 ? 2 : 3);
function mix(hex, to, f) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const c = (sh) => Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f);
  return '#' + ((1 << 24) + (c(16) << 16) + (c(8) << 8) + c(0)).toString(16).slice(1);
}
function tone(c, depth, night) {
  const fog = night ? BG.night : BG.light;
  const x = mix(c, fog, night ? [0, 0.22, 0.42][depth] : [0, 0.32, 0.56][depth]);
  return night ? mix(x, BG.night, 0.18) : x;
}
// Dark mode needs brighter, more saturated tops than the paper ramps, or the cells sink into the background.
const NIGHT_TOP = ['#f2a7bb', '#9fd47f', '#f2b45e', '#b9d6ea']; // spring pink, summer green, autumn amber, winter ice
function cellColor(season, lv, night) {
  if (!night) return RAMP[season][lv];
  // empty cells: the background lifted a little, so the grid outline stays readable
  if (lv === 0) return mix(BG.night, '#ffffff', 0.07);
  return mix(NIGHT_TOP[season], BG.night, [0.7, 0.5, 0.27, 0][lv - 1]);
}

// Static SVG markup per tree shape. Leaf colour comes from the --leaf custom property so it can animate.
const SHADOW = '<ellipse cx="20" cy="63" rx="13" ry="1.6" class="wf-shadow"/>';
const TRUNK = '<path d="M19 38 L21 38 L22.2 63 L17.8 63 Z" class="wf-trunk"/>';
const SNOW = '#fbfaf6';
function treeMarkup(shape, snowy) {
  let s = SHADOW + TRUNK;
  if (shape === 'pine') {
    s += '<polygon points="20,1 8,22 32,22" class="wf-leaf"/><polygon points="20,11 5,37 35,37" class="wf-leaf"/><polygon points="20,23 2,51 38,51" class="wf-leaf"/>';
    s += '<polygon points="20,1 8,22 20,22" class="wf-hi"/><polygon points="20,11 5,37 20,37" class="wf-hi"/><polygon points="20,23 2,51 20,51" class="wf-hi"/>';
    if (snowy) s += `<polygon points="20,1 14.5,10.5 25.5,10.5" fill="${SNOW}"/><polygon points="20,11 12,24.5 17,23 20,25 23,23 28,24.5" fill="${SNOW}"/><polygon points="20,23 10,38 15,36.5 20,38.5 25,36.5 30,38" fill="${SNOW}"/>`;
  } else if (shape === 'round') {
    s += '<circle cx="20" cy="24" r="18" class="wf-leaf"/><circle cx="14" cy="17" r="9" class="wf-hi"/><circle cx="25" cy="31" r="10" class="wf-lo"/>';
  } else if (shape === 'poplar') {
    s += '<ellipse cx="20" cy="28" rx="11.5" ry="26" class="wf-leaf"/><ellipse cx="15.5" cy="21" rx="5" ry="15" class="wf-hi"/>';
  } else {
    s += '<circle cx="20" cy="26" r="17" class="wf-leaf" opacity=".16"/>';
    s += '<path d="M20 62 L20 28 M20 46 L11 32 M20 41 L30 27 M20 35 L13 21 M20 33 L27 17 M11 32 L6 26 M30 27 L35 21 M13 21 L11 13 M27 17 L29 9" class="wf-branch"/>';
    if (snowy) s += `<circle cx="6" cy="26" r="1.8" fill="${SNOW}"/><circle cx="35" cy="21" r="1.8" fill="${SNOW}"/><circle cx="11" cy="13" r="1.8" fill="${SNOW}"/><circle cx="29" cy="9" r="1.8" fill="${SNOW}"/>`;
  }
  return s;
}

class ForestView extends MarkdownRenderChild {
  constructor(containerEl, plugin) {
    super(containerEl);
    this.plugin = plugin;
    this.firstRender = true;
    this.timers = [];
  }
  onload() {
    this.plugin.views.add(this);
    this.render();
  }
  onunload() {
    this.plugin.views.delete(this);
    this.timers.forEach(clearTimeout);
    if (this.ro) this.ro.disconnect();
  }

  // Scale the whole forest so it fits the visible pane (width and height) without scrolling.
  fit(tries = 0) {
    const root = this.containerEl;
    const scroller = root.closest('.cm-scroller, .markdown-preview-view');
    if (!scroller) {
      if (tries < 20) window.requestAnimationFrame(() => this.fit(tries + 1));
      return;
    }
    if (!this.ro) {
      this.ro = new ResizeObserver(() => this.fit());
      this.ro.observe(scroller);
    }
    // transform (not CSS zoom) so getBoundingClientRect stays in screen pixels for the slider maths
    const natH = root.offsetHeight;
    const availW = (root.parentElement || scroller).clientWidth;
    const availH = scroller.clientHeight - 56;
    if (!natH || !availW || availH <= 0) return;
    const s = Math.max(0.5, Math.min(1, availW / (W + 16), availH / natH));
    root.style.transform = s < 1 ? `scale(${s.toFixed(3)})` : '';
    root.style.marginBottom = s < 1 ? `${-(natH * (1 - s)).toFixed(0)}px` : '';
    // when the pane is narrower than the forest, centre the (unscaled) box on the pane before scaling
    root.style.marginLeft = availW < W ? `${((availW - W) / 2).toFixed(0)}px` : '';
  }

  render() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    const root = this.containerEl;
    root.empty();
    root.addClass('wf');
    const paper = this.plugin.settings.paper;
    root.toggleClass('wf-paper', paper);
    const night = (this.night = document.body.hasClass('theme-dark'));
    // The fog on distant trees and the grid colours are mixed with whatever sits behind the forest.
    if (night) BG.night = readThemeBg() || BG.night;
    else BG.light = paper ? PAPER : readThemeBg() || PAPER;
    const intro = this.firstRender;
    this.state = { day: null, tree: null, until: WEEKS - 1, scrubbing: false, mounted: !intro, intro };

    const notes = this.plugin.collect();
    const end = new Date();
    end.setHours(0, 0, 0, 0);
    const start = new Date(end);
    start.setDate(end.getDate() - end.getDay() - (WEEKS - 1) * 7);
    const weekOfDate = (d) => Math.floor(Math.round((d - start) / DAY) / 7);
    const weekOf = (k) => {
      const [y, m, d] = k.split('-').map(Number);
      return weekOfDate(new Date(y, m - 1, d));
    };
    Object.assign(this, { end, start, notes });

    const byDay = {};
    for (const n of notes) for (const d of n.dates) (byDay[d] = byDay[d] || []).push(n);
    this.byDay = byDay;

    // ── header
    const header = root.createDiv('wf-header');
    const introEl = header.createDiv('wf-intro');
    this.eyebrowEl = introEl.createSpan('wf-eyebrow');
    introEl.createDiv({ cls: 'wf-h1', text: this.plugin.title() });
    introEl.createEl('p', { cls: 'wf-lede', text: '每一棵樹是一篇筆記。樹的位置是它被種下的那一週，高度是它長出來的份量。' });
    const stats = header.createDiv('wf-stats');
    const stat = (label) => {
      const s = stats.createDiv('wf-stat');
      const num = s.createSpan('wf-num');
      s.createSpan({ cls: 'wf-num-label', text: label });
      return num;
    };
    this.treesNumEl = stat('棵樹');
    this.daysNumEl = stat('天在寫字');

    // ── stage (forest + grid share one coordinate system)
    const stage = root.createDiv('wf-scroll').createDiv('wf-stage');
    stage.style.width = `${W}px`;
    stage.addEventListener('mouseleave', () => this.set({ day: null, tree: null }));

    // No aria-label here: Obsidian turns aria-labels into hover tooltips.
    const forest = stage.createDiv('wf-forest');
    this.forestEl = forest;

    if (night) {
      for (let i = 0; i < 26; i++) {
        const s = ((i + 1) * 2654435761) >>> 0;
        const r = (1 + (s % 3) * 0.6).toFixed(1);
        forest.createSpan({ cls: 'wf-star' }).setCssStyles({
          left: `${s % W}px`, top: `${6 + ((s >>> 10) % 100)}px`, width: `${r}px`, height: `${r}px`,
          animationDuration: `${(2.5 + (s % 40) / 10).toFixed(1)}s`, animationDelay: `${(-(s % 30) / 10).toFixed(1)}s`,
        });
      }
    }
    this.hazeEl = forest.createSpan('wf-haze');
    this.particlesEl = forest.createSpan('wf-particles');
    this.particleKey = null;

    // annotation next to the first tree
    const firstKey = notes.reduce((m, n) => (n.dates[0] < m ? n.dates[0] : m), '9999');
    const firstCol = Math.max(0, weekOf(firstKey));
    this.firstNoteEl = null;
    if (notes.length && X0 + firstCol * PITCH > 230) {
      const fn = forest.createSpan({ cls: 'wf-firstnote', text: `${+firstKey.slice(5, 7)} 月 ${+firstKey.slice(8, 10)} 日，種下第一棵樹` });
      fn.createSpan('wf-firstnote-rule');
      fn.style.right = `${W - (X0 + firstCol * PITCH) + 22}px`;
      this.firstNoteEl = fn;
    }

    // trees
    const perCol = {};
    this.trees = notes
      .map((n) => {
        const col = Math.max(0, weekOf(n.dates[0]));
        const k = (perCol[col] = (perCol[col] || 0) + 1);
        const depth = (k - 1) % 3;
        const hash = hashOf(n.title);
        const h0 = n.size < 800 ? 44 : n.size < 4000 ? 78 : n.size < 10000 ? 116 : 156;
        const h = Math.round(h0 * [1, 0.8, 0.64][depth]);
        const w = Math.round(h * 0.6);
        const jitter = ((hash % 9) - 4) * 1.5 + (k > 3 ? 9 : 0);
        const cx = X0 + col * PITCH + 7.5 + jitter;
        return {
          n, col, depth, hash, h, w,
          left: Math.max(X0, Math.min(cx - w / 2, W - w)),
          base: n.size < 800 ? 'round' : ['pine', 'round', 'poplar'][hash % 3],
          lastWeek: weekOf(n.dates[n.dates.length - 1]),
        };
      })
      .sort((a, b) => b.depth - a.depth);
    for (const t of this.trees) {
      const el = forest.createSpan('wf-tree');
      el.setCssStyles({ left: `${t.left}px`, bottom: `${t.depth * 18}px`, width: `${t.w}px`, height: `${t.h}px` });
      const svgEl = el.createSvg('svg', { attr: { viewBox: '0 0 40 64', preserveAspectRatio: 'none', width: '100%', height: '100%', 'aria-hidden': 'true' }, cls: 'wf-sway' });
      svgEl.style.animationDuration = `${(5 + (t.hash % 30) / 10).toFixed(1)}s`;
      svgEl.style.animationDelay = `${(-(t.hash % 50) / 10).toFixed(1)}s`;
      el.addEventListener('mouseenter', () => this.set({ tree: t.n, day: null }));
      el.addEventListener('click', (e) => this.plugin.app.workspace.openLinkText(t.n.file.path, '', Keymap.isModEvent(e)));
      Object.assign(t, { el, svgEl, sig: null, flies: null });
    }

    // foreground layer (in front of trees) for big snowflakes
    this.frontEl = forest.createSpan('wf-particles wf-front');

    // soil line = timeline. A plain div slider (not <input type=range>) so Obsidian's own range styles can't move it.
    const labelId = `wf-soil-label-${Math.random().toString(36).slice(2, 8)}`;
    forest.createSpan({ cls: 'wf-sr', text: '沿著土地移動，回到過去的某一週' }).id = labelId;
    const soil = forest.createDiv('wf-soil');
    soil.setAttr('role', 'slider');
    soil.setAttr('tabindex', '0');
    soil.setAttr('aria-labelledby', labelId);
    soil.setAttr('aria-valuemin', '0');
    soil.setAttr('aria-valuemax', String(WEEKS - 1));
    this.thumbEl = soil.createSpan('wf-thumb');
    const scrubTo = (v) => {
      v = Math.max(0, Math.min(WEEKS - 1, v));
      if (v !== this.state.until || !this.state.scrubbing) this.set({ until: v, scrubbing: true, day: null, tree: null });
    };
    const fromPointer = (e) => {
      const r = soil.getBoundingClientRect();
      const zoom = r.width / soil.offsetWidth || 1; // current fit scale
      scrubTo(Math.round(((e.clientX - r.left) / zoom - 7.5) / PITCH));
    };
    const endScrub = () => this.set({ until: WEEKS - 1, scrubbing: false });
    soil.addEventListener('pointermove', fromPointer);
    soil.addEventListener('pointerdown', (e) => { soil.setPointerCapture(e.pointerId); fromPointer(e); });
    soil.addEventListener('pointerleave', endScrub);
    soil.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') endScrub(); });
    soil.addEventListener('blur', endScrub);
    soil.addEventListener('keydown', (e) => {
      const u = this.state.scrubbing ? this.state.until : WEEKS - 1;
      if (e.key === 'ArrowLeft') scrubTo(u - 1);
      else if (e.key === 'ArrowRight') scrubTo(u + 1);
      else if (e.key === 'Home') scrubTo(0);
      else if (e.key === 'End') scrubTo(WEEKS - 1);
      else return;
      e.preventDefault();
    });
    this.soilEl = soil;

    // scrub cursor + chip
    this.cursorEl = stage.createSpan('wf-cursor');
    this.chipEl = stage.createSpan('wf-chip');

    // months
    const months = stage.createDiv('wf-months');
    months.createSpan();
    let lastMonth = -1;
    for (let w = 0; w < WEEKS; w++) {
      const d = new Date(start);
      d.setDate(start.getDate() + w * 7);
      const m = d.getMonth();
      months.createSpan({ text: w > 0 && m !== lastMonth ? `${m + 1}月` : '' });
      lastMonth = m;
    }

    // grid
    const gridRow = stage.createDiv('wf-gridrow');
    const dow = gridRow.createDiv('wf-dow');
    ['', '一', '', '三', '', '五', ''].forEach((t) => dow.createSpan({ text: t }));
    const grid = gridRow.createDiv('wf-grid');
    this.gridEl = grid;
    this.cells = [];
    const today = dayKey(end);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const k = dayKey(d);
      const n = (byDay[k] || []).length;
      const el = grid.createSpan('wf-cell');
      el.addEventListener('mouseenter', () => this.set({ day: k, tree: null }));
      this.cells.push({ el, k, n, lv: level(n), week: weekOfDate(d), today: k === today });
    }

    // footer
    const footer = root.createDiv('wf-footer');
    const cap = footer.createDiv('wf-caption');
    cap.setAttr('aria-live', 'polite');
    this.capLeadEl = cap.createSpan('wf-cap-lead');
    this.capItemsEl = cap.createSpan('wf-cap-items');
    this.capTailEl = cap.createSpan('wf-cap-tail');
    const legend = footer.createDiv('wf-legend');
    legend.createSpan({ text: '少' });
    this.legendEls = [0, 1, 2, 3, 4].map(() => legend.createSpan('wf-swatch'));
    legend.createSpan({ text: '多' });

    this.update();
    window.requestAnimationFrame(() => this.fit());

    if (intro) {
      this.timers.push(window.setTimeout(() => this.set({ mounted: true }), 120));
      this.timers.push(window.setTimeout(() => this.set({ intro: false }), 2400));
    }
    this.firstRender = false;
  }

  set(patch) {
    let changed = false;
    for (const k in patch) if (this.state[k] !== patch[k]) { this.state[k] = patch[k]; changed = true; }
    if (changed) this.update();
  }

  update() {
    const st = this.state;
    const night = this.night;
    const glow = night ? GLOW.night : GLOW.light;
    const until = st.until;
    const shownDate = until >= WEEKS - 1 ? this.end : new Date(this.start.getTime() + (until * 7 + 6) * DAY);
    const season = seasonOf(shownDate.getMonth() + 1);
    const winter = season === 3;
    const lit = new Set(st.day ? this.byDay[st.day] || [] : st.tree ? [st.tree] : []);
    const anyFocus = !!(st.day || st.tree);

    // trees
    let shownTrees = 0;
    for (const t of this.trees) {
      const planted = t.col <= until;
      const grown = t.lastWeek <= until;
      if (planted) shownTrees++;
      const isLit = planted && lit.has(t.n);
      const g = !st.mounted || !planted ? 0 : grown ? 1 : 0.72;
      const shape = winter && t.base !== 'pine' ? 'bare' : t.base;
      const pick = (arr) => arr[t.hash % arr.length];
      const leaf = t.base === 'pine'
        ? (winter ? pick(PAL.winterPine) : pick(PAL.ever))
        : season === 0 ? (t.hash % 3 === 0 ? pick(PAL.blossom) : pick(PAL.spring))
        : season === 1 ? pick(PAL.summer)
        : season === 2 ? pick(PAL.autumn) : pick(PAL.bare);
      const snowy = winter && !isLit;
      const sig = shape + snowy;
      if (t.sig !== sig) {
        t.svgEl.innerHTML = treeMarkup(shape, snowy);
        t.sig = sig;
      }
      t.el.style.setProperty('--leaf', isLit ? glow : tone(leaf, t.depth, night));
      t.el.style.transform = `scale(${g})`;
      t.el.style.transitionDelay = `${st.intro ? 200 + t.col * 22 + t.depth * 60 : 0}ms, 0ms, 0ms`;
      t.el.style.opacity = g === 0 ? '0' : anyFocus && !isLit ? '.35' : '1';
      t.el.style.filter = isLit ? `drop-shadow(0 0 10px ${glow}) drop-shadow(0 0 22px ${glow}66)` : 'none';
      t.el.toggleClass('is-hidden', !planted);
      if (isLit && !t.flies) {
        t.flies = [0, 1, 2].map((i) => {
          const f = t.el.createSpan({ cls: 'wf-fly' });
          f.setCssStyles({
            left: `${20 + ((t.hash >>> (i * 3)) % 60)}%`, top: `${8 + i * 14}%`,
            animationDuration: `${(2.4 + i * 0.7).toFixed(1)}s`, animationDelay: `${(i * 0.6).toFixed(1)}s`,
          });
          f.style.setProperty('--dx', `${((t.hash >>> i) % 21) - 10}px`);
          return f;
        });
      } else if (!isLit && t.flies) {
        t.flies.forEach((f) => f.remove());
        t.flies = null;
      }
    }

    // season atmosphere
    const pkey = `${season}${night}`;
    if (this.particleKey !== pkey) {
      this.particleKey = pkey;
      this.particlesEl.empty();
      this.frontEl.empty();
      const P = PART[season];
      // On paper, white snow disappears: use a pale blue-grey in light mode.
      const colors = winter && !night ? SNOW_LIGHT : P.color || [];
      for (let i = 0; i < (P.n || 0); i++) {
        const r = ((i + 3) * 2246822519) >>> 0;
        const sz = 0.6 + (r % 7) / 10;
        const color = colors[r % colors.length];
        const p = this.particlesEl.createSpan('wf-particle');
        p.setCssStyles({
          left: `${r % W}px`, width: `${(P.w * sz).toFixed(1)}px`, height: `${(P.h * sz).toFixed(1)}px`,
          borderRadius: P.radius, background: night ? mix(color, BG.night, 0.25) : color,
          animationDuration: `${(P.dur + ((r >>> 9) % 6)).toFixed(1)}s`, animationDelay: `${(-((r >>> 5) % 100) / 10).toFixed(1)}s`,
        });
        p.style.setProperty('--drift', `${((r >>> 7) % 80) - 40}px`);
        p.style.setProperty('--rot', `${winter ? 0 : 180 + ((r >>> 4) % 360)}deg`);
      }
      // Foreground flakes: bigger, soft, faster, drawn in front of the trees for depth.
      if (winter) {
        for (let i = 0; i < 9; i++) {
          const r = ((i + 11) * 2654435761) >>> 0;
          const size = 8 + (r % 7);
          const p = this.frontEl.createSpan('wf-particle wf-flake-front');
          p.setCssStyles({
            left: `${r % W}px`, width: `${size}px`, height: `${size}px`, borderRadius: '50%',
            background: night ? 'rgba(236, 242, 247, 0.38)' : 'rgba(150, 174, 194, 0.5)',
            animationDuration: `${(5 + ((r >>> 9) % 4)).toFixed(1)}s`, animationDelay: `${(-((r >>> 5) % 80) / 10).toFixed(1)}s`,
          });
          p.style.setProperty('--drift', `${((r >>> 7) % 120) - 60}px`);
          p.style.setProperty('--rot', '0deg');
        }
      }
    }
    this.forestEl.style.borderBottomColor = winter ? (night ? '#6d7377' : '#d9d6cc') : '';
    this.hazeEl.style.background = winter ? (night ? 'rgba(210,225,240,.07)' : 'rgba(255,255,255,.55)') : '';

    // grid
    let shownDays = 0;
    const treeDates = st.tree ? new Set(st.tree.dates) : null;
    for (const c of this.cells) {
      if (c.n && c.week <= until) shownDays++;
      c.el.style.background = cellColor(season, c.lv, night);
      c.el.style.opacity = c.week > until ? '.25' : '1';
      const ringed = c.k === st.day || (treeDates && treeDates.has(c.k));
      c.el.style.boxShadow = ringed ? `0 0 0 2px ${glow}, 0 0 10px ${glow}` : c.today ? '0 0 0 1.5px var(--wf-ink)' : 'none';
    }
    this.legendEls.forEach((el, lv) => { el.style.background = cellColor(season, lv, night); });

    // header
    this.eyebrowEl.setText(`Field notes · ${shownDate.getFullYear()} · ${SEASON_EN[season]} ${SEASON_ZH[season]}`);
    this.treesNumEl.setText(String(shownTrees));
    this.daysNumEl.setText(String(shownDays));

    // scrub cursor
    const weekEnd = new Date(this.start.getTime() + (until * 7 + 6) * DAY);
    const untilText = until >= WEEKS - 1 ? '今天' : md(dayKey(weekEnd));
    const x = `${X0 + until * PITCH + 7.5}px`;
    this.cursorEl.toggleClass('is-on', st.scrubbing);
    this.chipEl.toggleClass('is-on', st.scrubbing);
    this.cursorEl.style.left = x;
    this.chipEl.style.left = x;
    this.chipEl.setText(`${untilText} · ${SEASON_ZH[season]}`);
    this.thumbEl.style.left = `${until * PITCH + 7.5 - 7}px`;
    this.soilEl.setAttr('aria-valuenow', String(until));
    this.soilEl.setAttr('aria-valuetext', untilText);
    if (this.firstNoteEl) this.firstNoteEl.style.opacity = anyFocus || st.scrubbing || !st.mounted ? '0' : '1';

    // caption
    let lead = '';
    let items = [];
    let tail = '指著格子，那天寫過的樹會亮起來　·　指著樹，看它在哪幾天長大　·　沿著土地滑過去，看森林長出來';
    if (st.scrubbing) { lead = untilText; tail = `那週，森林裡有 ${shownTrees} 棵樹`; }
    if (st.day) {
      const names = (this.byDay[st.day] || []).map((n) => n.title);
      lead = md(st.day);
      items = names;
      tail = names.length ? '' : '這天森林很安靜';
    }
    if (st.tree) {
      const d = st.tree.dates;
      lead = st.tree.title;
      tail = `種下 ${md(d[0])}${d.length > 1 ? `，${md(d[d.length - 1])} 又長高了一些` : ''}`;
    }
    this.capLeadEl.setText(lead);
    this.capLeadEl.toggleClass('is-empty', !lead);
    this.capItemsEl.empty();
    items.forEach((t) => this.capItemsEl.createSpan({ cls: 'wf-cap-chip', text: t }));
    this.capTailEl.setText(tail);
  }
}

class ForestSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    const s = this.plugin.settings;
    const save = async () => { await this.plugin.persist(); this.plugin.refreshAll(); };
    containerEl.empty();

    new Setting(containerEl)
      .setName('不要種進森林的資料夾或檔案')
      .setDesc('一行一個路徑，例如「Templates」或「Inbox/草稿.md」。放森林的那篇筆記會自動排除。')
      .addTextArea((ta) => {
        ta.setPlaceholder('Templates\nArchive').setValue(s.exclude.join('\n')).onChange(async (v) => {
          s.exclude = v.split('\n').map((x) => x.trim()).filter(Boolean);
          await save();
        });
        ta.inputEl.rows = 5;
      });

    containerEl.createEl('h3', { text: '日期從哪裡來' });
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: '樹會種在筆記被建立的那一週，之後每次更新都會在 grid 上留下紀錄。筆記沒有建立日期的欄位時，改用檔案的建立時間。',
    });
    new Setting(containerEl)
      .setName('建立日期的屬性名稱')
      .setDesc('frontmatter 裡記錄建立日期的欄位，例如 created、date。')
      .addText((t) => t.setPlaceholder('created').setValue(s.createdKey).onChange(async (v) => {
        s.createdKey = v.trim();
        await save();
      }));
    new Setting(containerEl)
      .setName('更新日期的屬性名稱')
      .setDesc('frontmatter 裡記錄最後更新日期的欄位，例如 updated、modified。')
      .addText((t) => t.setPlaceholder('updated').setValue(s.updatedKey).onChange(async (v) => {
        s.updatedKey = v.trim();
        await save();
      }));

    containerEl.createEl('h3', { text: '外觀' });
    let titleInput;
    new Setting(containerEl)
      .setName('標題')
      .setDesc('森林上方的大標題：用這個 vault 的名稱，或自己取一個。')
      .addDropdown((dd) => dd
        .addOption('custom', '自訂')
        .addOption('vault', `Vault 名稱（${this.app.vault.getName()}）`)
        .setValue(s.titleMode)
        .onChange(async (v) => {
          s.titleMode = v;
          titleInput.setDisabled(v !== 'custom');
          await save();
        }))
      .addText((t) => {
        titleInput = t;
        t.setPlaceholder(DEFAULT_TITLE).setValue(s.titleText).setDisabled(s.titleMode !== 'custom')
          .onChange(async (v) => {
            s.titleText = v;
            await save();
          });
      });
    new Setting(containerEl)
      .setName('亮色模式使用米紙背景')
      .setDesc('開啟時，放森林的那一頁會換成米紙色。關閉時跟著你的主題走。深色模式一律跟著主題。')
      .addToggle((tg) => tg.setValue(s.paper).onChange(async (v) => {
        s.paper = v;
        await save();
      }));
  }
}

module.exports = class WritingForest extends Plugin {
  async onload() {
    const saved = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULTS, saved.settings || {});
    this.log = saved.log || {};
    this.views = new Set();
    this.hosts = new Set(); // notes that display the forest; they never become trees themselves
    this.saveLater = debounce(() => this.persist(), 2000, true);
    this.refreshLater = debounce(() => this.refreshAll(), 1500, true);

    this.registerMarkdownCodeBlockProcessor('writing-forest', (_src, el, ctx) => {
      if (ctx.sourcePath) this.hosts.add(ctx.sourcePath);
      ctx.addChild(new ForestView(el, this));
    });
    this.addSettingTab(new ForestSettings(this.app, this));

    // Only start listening once the vault has loaded, so startup "create" events are not logged.
    this.app.workspace.onLayoutReady(() => {
      const track = (file) => {
        if (!(file instanceof TFile) || file.extension !== 'md' || this.isExcluded(file.path)) return;
        const k = dayKey(new Date());
        const arr = this.log[k] || (this.log[k] = []);
        if (!arr.includes(file.path)) {
          arr.push(file.path);
          this.saveLater();
        }
        this.refreshLater();
      };
      this.registerEvent(this.app.vault.on('modify', track));
      this.registerEvent(this.app.vault.on('create', track));
      this.registerEvent(this.app.vault.on('delete', () => this.refreshLater()));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
        for (const k in this.log) this.log[k] = this.log[k].map((p) => (p === oldPath ? file.path : p));
        this.saveLater();
        this.refreshLater();
      }));
      this.registerEvent(this.app.metadataCache.on('resolved', () => this.refreshLater()));
      this.registerEvent(this.app.workspace.on('css-change', () => this.refreshAll()));
      // A note holding the forest that opens in Live Preview should show the forest, not its source.
      this.registerEvent(this.app.workspace.on('file-open', () => window.setTimeout(() => this.revealForests(false), 50)));
      // Notes opened before this plugin loaded (e.g. by the Homepage plugin at startup) may still show the raw block.
      // Wait a moment so plugins that swap tabs at startup (Homepage) finish first; never fight them over a tab.
      this.timers = [window.setTimeout(() => this.revealForests(true), 800)];
    });
  }

  onunload() {
    (this.timers || []).forEach(clearTimeout);
  }

  // Gentle by design: only re-render content or move the cursor. Never rebuild or replace a tab.
  async revealForests(redraw) {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const view = leaf.view;
      const file = view && view.file;
      if (!file || !view.containerEl.isConnected) continue;
      const text = await this.app.vault.cachedRead(file);
      if (!text.includes('```writing-forest')) continue;
      // the tab may have been closed or switched to another note while we were reading
      if (leaf.view !== view || view.file !== file || !view.containerEl.isConnected) continue;
      if (view.getMode() === 'preview') {
        if (redraw && !view.containerEl.querySelector('.wf')) view.previewMode.rerender(true);
        continue;
      }
      // Live Preview: park the cursor after the block so it renders instead of showing the source.
      const editor = view.editor;
      if (editor) {
        const last = editor.lastLine();
        editor.setCursor({ line: last, ch: editor.getLine(last).length });
      }
    }
  }

  async persist() {
    await this.saveData({ settings: this.settings, log: this.log });
  }

  refreshAll() {
    this.views.forEach((v) => v.render());
  }

  title() {
    const { titleMode, titleText } = this.settings;
    if (titleMode === 'vault') return this.app.vault.getName();
    return (titleText || '').trim() || DEFAULT_TITLE;
  }

  isExcluded(path) {
    if (this.hosts.has(path)) return true;
    return this.settings.exclude.some((e) => path === e || path.startsWith(e.replace(/\/$/, '') + '/'));
  }

  collect() {
    const fromLog = {};
    for (const k in this.log) for (const p of this.log[k]) (fromLog[p] = fromLog[p] || new Set()).add(k);
    const { createdKey, updatedKey } = this.settings;
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => !this.isExcluded(f.path))
      .map((f) => {
        const fm = (this.app.metadataCache.getFileCache(f) || {}).frontmatter || {};
        const s = new Set(fromLog[f.path] || []);
        const created = toDayKey(createdKey && fm[createdKey]);
        // No creation property: fall back to the file's creation time, not its modification time,
        // so notes edited on the same day don't all pile into one column.
        s.add(created || dayKey(new Date(f.stat.ctime)));
        const updated = toDayKey(updatedKey && fm[updatedKey]);
        if (updated) s.add(updated);
        s.add(dayKey(new Date(f.stat.mtime)));
        return { file: f, title: f.basename, size: f.stat.size, dates: [...s].sort() };
      });
  }
};
