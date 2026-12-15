# Install the Writing Forest plugin and theme into an Obsidian vault (Windows).
#
#   Right-click install.ps1 -> "Run with PowerShell"
#   or:  powershell -ExecutionPolicy Bypass -File install.ps1
#   or:  powershell -ExecutionPolicy Bypass -File install.ps1 "C:\Users\me\Documents\MyVault"
#
# Only copies files. Your writing log (data.json) and settings are never touched,
# so running it again simply updates to this version.

param([string]$Vault = '')

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$Here        = $PSScriptRoot
$PluginSrc   = Join-Path $Here 'plugin'
$ThemeSrc    = Join-Path $Here 'theme'
$PluginFiles = @('manifest.json', 'main.js', 'styles.css')
$ThemeFiles  = @('manifest.json', 'theme.css')

# When started from the right-click menu the window closes at the end; keep it open.
function Pause-Exit([int]$code) {
  Write-Host ''
  Read-Host '按 Enter 結束' | Out-Null
  exit $code
}
function Say([string]$msg = '') { Write-Host $msg }
function Ok([string]$msg)       { Write-Host "  ✓ $msg" }
function Fail([string]$msg)     { Write-Host "✗ $msg" -ForegroundColor Red; Pause-Exit 1 }

function Ask-Yes([string]$question, [bool]$default) {
  $hint = if ($default) { '[Y/n]' } else { '[y/N]' }
  $ans = Read-Host "$question $hint"
  if ([string]::IsNullOrWhiteSpace($ans)) { return $default }
  return $ans.Trim() -match '^[Yy]'
}

# ── sanity: run from the release folder
foreach ($f in $PluginFiles) { if (-not (Test-Path -LiteralPath (Join-Path $PluginSrc $f))) { Fail "找不到 plugin\$($f)，請在 obsidian-writing-forest 資料夾裡執行這個腳本。" } }
foreach ($f in $ThemeFiles)  { if (-not (Test-Path -LiteralPath (Join-Path $ThemeSrc $f)))  { Fail "找不到 theme\$($f)，請在 obsidian-writing-forest 資料夾裡執行這個腳本。" } }

Say 'Writing Forest 安裝程式'
Say ''

# ── question 1: what to install
Say '要安裝哪些？'
Say '  1) 外掛 plugin'
Say '  2) 主題 theme'
Say '  3) 兩個都裝 both'
$choice = Read-Host '請選 1、2 或 3 [3]'
if ([string]::IsNullOrWhiteSpace($choice)) { $choice = '3' }
switch ($choice.Trim().ToLower()) {
  { $_ -in '1', 'plugin' } { $InstallPlugin = $true;  $InstallTheme = $false; break }
  { $_ -in '2', 'theme' }  { $InstallPlugin = $false; $InstallTheme = $true;  break }
  { $_ -in '3', 'both' }   { $InstallPlugin = $true;  $InstallTheme = $true;  break }
  default { Fail "看不懂「$($choice)」，請輸入 1、2 或 3。" }
}

# ── question 2: create a Home note (only meaningful with the plugin)
$CreateHome = $false
if ($InstallPlugin) {
  Say ''
  $CreateHome = Ask-Yes '要自動產生一篇 Home.md 放森林嗎？' $true
}
Say ''

# ── question 3: vault path (skipped when given as an argument)
if ([string]::IsNullOrWhiteSpace($Vault)) {
  Say '請輸入你的 Obsidian vault 路徑（也可以把 vault 資料夾從檔案總管直接拖進這個視窗）：'
  $Vault = Read-Host '>'
}
# tidy up what a drag-and-drop or copy-paste leaves behind: spaces, quotes, a leading "& ", ~, trailing slash
$Vault = $Vault.Trim()
if ($Vault.StartsWith('& ')) { $Vault = $Vault.Substring(2).Trim() }
$Vault = $Vault.Trim('"', "'")
if ($Vault -eq '~' -or $Vault.StartsWith('~\') -or $Vault.StartsWith('~/')) { $Vault = $HOME + $Vault.Substring(1) }
$Vault = [Environment]::ExpandEnvironmentVariables($Vault)
$Vault = $Vault.TrimEnd('\', '/')

if ([string]::IsNullOrWhiteSpace($Vault)) { Fail '沒有輸入路徑。' }
if (-not (Test-Path -LiteralPath $Vault -PathType Container)) { Fail "找不到資料夾：$($Vault)" }
$Vault = (Resolve-Path -LiteralPath $Vault).ProviderPath

# ── summary + confirmation: nothing is written before this
$What = if ($InstallPlugin -and $InstallTheme) { '外掛 + 主題' } elseif ($InstallPlugin) { '外掛' } else { '主題' }
$HomePath = Join-Path $Vault 'Home.md'
if (-not $InstallPlugin)            { $HomeTxt = '（只裝主題，不需要）' }
elseif (-not $CreateHome)           { $HomeTxt = '不要' }
elseif (Test-Path -LiteralPath $HomePath) { $HomeTxt = '要（但 Home.md 已經存在，不會覆蓋）' }
else                                { $HomeTxt = '要' }

Say ''
Say '請確認：'
Say "  安裝項目：$($What)"
Say "  產生 Home.md：$($HomeTxt)"
Say "  Vault 路徑：$($Vault)"
if (-not (Test-Path -LiteralPath (Join-Path $Vault '.obsidian') -PathType Container)) {
  Say ''
  Say '  注意：這個資料夾裡沒有 .obsidian，看起來不是 Obsidian vault（或還沒用 Obsidian 打開過）。'
}
Say ''
if (-not (Ask-Yes '確定要開始安裝嗎？' $false)) { Fail '已取消，沒有安裝任何東西。' }
Say ''

# ── plugin
if ($InstallPlugin) {
  $dest = Join-Path $Vault '.obsidian\plugins\writing-forest'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($f in $PluginFiles) { Copy-Item -LiteralPath (Join-Path $PluginSrc $f) -Destination (Join-Path $dest $f) -Force }
  Ok '外掛 → .obsidian\plugins\writing-forest\'
  if (Test-Path -LiteralPath (Join-Path $dest 'data.json')) { Ok '保留了原本的寫作紀錄和設定（data.json）' }
}

# ── theme
if ($InstallTheme) {
  $dest = Join-Path $Vault '.obsidian\themes\Writing Forest'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($f in $ThemeFiles) { Copy-Item -LiteralPath (Join-Path $ThemeSrc $f) -Destination (Join-Path $dest $f) -Force }
  Ok '主題 → .obsidian\themes\Writing Forest\'
}

# ── Home note
$Fence = '```'
if ($CreateHome) {
  if (Test-Path -LiteralPath $HomePath) {
    Say '  注意：Home.md 已經存在，沒有覆蓋。把下面兩行貼進任何一篇筆記就能看到森林：'
    Say "      $($Fence)writing-forest"
    Say "      $($Fence)"
  } else {
    # UTF-8 without BOM, LF line endings, like every other note
    [System.IO.File]::WriteAllText($HomePath, "$($Fence)writing-forest`n$($Fence)`n", (New-Object System.Text.UTF8Encoding $false))
    Ok '建立了 Home.md'
  }
} elseif ($InstallPlugin) {
  Say '  沒有建立 Home.md。把下面兩行貼進任何一篇筆記就能看到森林：'
  Say "      $($Fence)writing-forest"
  Say "      $($Fence)"
}

# ── next steps
Say ''
Say '完成！接下來在 Obsidian 裡：'
$n = 1
Say "  $n. 按 Ctrl+R 重新載入 Obsidian"; $n++
if ($InstallPlugin) { Say "  $n. 設定 → 第三方外掛 → 打開「Writing Forest」"; $n++ }
if ($InstallTheme)  { Say "  $n. 設定 → 外觀 → 主題 → 選「Writing Forest」"; $n++ }
if ($InstallPlugin) { Say "  $n. 打開放森林的筆記，就能看到你的森林" }
Pause-Exit 0
