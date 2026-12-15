#!/usr/bin/env bash
# Install the Writing Forest plugin and theme into an Obsidian vault.
#
#   ./install.sh                 # asks for the vault path
#   ./install.sh ~/Notes/MyVault # or pass it directly
#
# Only copies files. Your writing log (data.json) and settings are never touched,
# so running it again simply updates to this version.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_SRC="$HERE/plugin"
THEME_SRC="$HERE/theme"
PLUGIN_FILES=(manifest.json main.js styles.css)
THEME_FILES=(manifest.json theme.css)

say()  { printf '%s\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }

ask_yes() { # ask_yes "question" default(y|n)
  local q="$1" def="$2" hint ans
  [[ "$def" == y ]] && hint="[Y/n]" || hint="[y/N]"
  read -r -p "$q $hint " ans || ans=""
  ans="${ans:-$def}"
  [[ "$ans" =~ ^[Yy] ]]
}

# ── sanity: run from the release folder
for f in "${PLUGIN_FILES[@]}"; do [[ -f "$PLUGIN_SRC/$f" ]] || fail "找不到 plugin/$f，請在 obsidian-writing-forest 資料夾裡執行這個腳本。"; done
for f in "${THEME_FILES[@]}";  do [[ -f "$THEME_SRC/$f"  ]] || fail "找不到 theme/$f，請在 obsidian-writing-forest 資料夾裡執行這個腳本。"; done

say "Writing Forest 安裝程式"
say ""

# ── question 1: what to install
say "要安裝哪些？"
say "  1) 外掛 plugin"
say "  2) 主題 theme"
say "  3) 兩個都裝 both"
read -r -p "請選 1、2 或 3 [3] " CHOICE || CHOICE=""
case "$(printf '%s' "${CHOICE:-3}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')" in
  1|plugin) INSTALL_PLUGIN=true;  INSTALL_THEME=false ;;
  2|theme)  INSTALL_PLUGIN=false; INSTALL_THEME=true ;;
  3|both)   INSTALL_PLUGIN=true;  INSTALL_THEME=true ;;
  *) fail "看不懂「${CHOICE}」，請輸入 1、2 或 3。" ;;
esac

# ── question 2: create a Home note (only meaningful with the plugin)
CREATE_HOME=false
if $INSTALL_PLUGIN; then
  say ""
  ask_yes "要自動產生一篇 Home.md 放森林嗎？" y && CREATE_HOME=true
fi
say ""

# ── question 3: vault path (skipped when given as an argument)
VAULT="${1:-}"
if [[ -z "$VAULT" ]]; then
  say "請輸入你的 Obsidian vault 路徑（也可以把 vault 資料夾直接拖進這個視窗）："
  read -r -p "> " VAULT || true
fi
# tidy up what a drag-and-drop or copy-paste leaves behind: surrounding spaces, quotes, escaped spaces, ~
VAULT="$(printf '%s' "$VAULT" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
VAULT="${VAULT%\"}"; VAULT="${VAULT#\"}"; VAULT="${VAULT%\'}"; VAULT="${VAULT#\'}"
VAULT="${VAULT//\\ / }"
VAULT="${VAULT/#\~/$HOME}"
VAULT="${VAULT%/}"
[[ -n "$VAULT" ]] || fail "沒有輸入路徑。"
[[ -d "$VAULT" ]] || fail "找不到資料夾：${VAULT}"

# ── summary + confirmation: nothing is written before this
case "$INSTALL_PLUGIN$INSTALL_THEME" in
  truetrue)  WHAT="外掛 + 主題" ;;
  truefalse) WHAT="外掛" ;;
  falsetrue) WHAT="主題" ;;
esac
if ! $INSTALL_PLUGIN; then HOME_TXT="（只裝主題，不需要）"
elif $CREATE_HOME; then
  if [[ -e "$VAULT/Home.md" ]]; then HOME_TXT="要（但 Home.md 已經存在，不會覆蓋）"; else HOME_TXT="要"; fi
else HOME_TXT="不要"; fi

say ""
say "請確認："
say "  安裝項目：${WHAT}"
say "  產生 Home.md：${HOME_TXT}"
say "  Vault 路徑：${VAULT}"
if [[ ! -d "$VAULT/.obsidian" ]]; then
  say ""
  say "  注意：這個資料夾裡沒有 .obsidian，看起來不是 Obsidian vault（或還沒用 Obsidian 打開過）。"
fi
say ""
ask_yes "確定要開始安裝嗎？" n || fail "已取消，沒有安裝任何東西。"
say ""

# ── plugin
if $INSTALL_PLUGIN; then
  dest="$VAULT/.obsidian/plugins/writing-forest"
  mkdir -p "$dest"
  for f in "${PLUGIN_FILES[@]}"; do cp "$PLUGIN_SRC/$f" "$dest/$f"; done
  ok "外掛 → .obsidian/plugins/writing-forest/"
  if [[ -f "$dest/data.json" ]]; then ok "保留了原本的寫作紀錄和設定（data.json）"; fi
fi

# ── theme
if $INSTALL_THEME; then
  dest="$VAULT/.obsidian/themes/Writing Forest"
  mkdir -p "$dest"
  for f in "${THEME_FILES[@]}"; do cp "$THEME_SRC/$f" "$dest/$f"; done
  ok "主題 → .obsidian/themes/Writing Forest/"
fi

# ── Home note
if $CREATE_HOME; then
  if [[ -e "$VAULT/Home.md" ]]; then
    say "  注意：Home.md 已經存在，沒有覆蓋。把下面兩行貼進任何一篇筆記就能看到森林："
    say '      ```writing-forest'
    say '      ```'
  else
    printf '```writing-forest\n```\n' > "$VAULT/Home.md"
    ok "建立了 Home.md"
  fi
elif $INSTALL_PLUGIN; then
  say "  沒有建立 Home.md。把下面兩行貼進任何一篇筆記就能看到森林："
  say '      ```writing-forest'
  say '      ```'
fi

# ── next steps
say ""
say "完成！接下來在 Obsidian 裡："
n=1
say "  $n. 按 Cmd+R（Windows/Linux 是 Ctrl+R）重新載入 Obsidian"; n=$((n+1))
if $INSTALL_PLUGIN; then
  say "  $n. 設定 → 第三方外掛 → 打開「Writing Forest」"; n=$((n+1))
fi
if $INSTALL_THEME; then
  say "  $n. 設定 → 外觀 → 主題 → 選「Writing Forest」"; n=$((n+1))
fi
if $INSTALL_PLUGIN; then
  say "  $n. 打開放森林的筆記，就能看到你的森林"
fi
