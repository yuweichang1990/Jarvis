# 把技能套件 src/jarvis/ 佈署到 .claude/skills/jarvis/（開發用）
# 用法：
#   .\scripts\install-skill.ps1            # 佈到本 repo 的 .claude/skills/jarvis（只在本 repo 生效）
#   .\scripts\install-skill.ps1 -Global    # 佈到 ~/.claude/skills/jarvis（所有專案生效）
#（bash 版 scripts/install-skill.sh 的對應參數是 --global，行為相同）
# 原始碼唯一真相源在 src/jarvis/；佈署目標是產物，每次執行整份重建（先清後拷）。
param(
    [switch]$Global
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $repoRoot "src\jarvis"
if (-not (Test-Path (Join-Path $source "SKILL.md"))) {
    Write-Error "找不到 $source\SKILL.md——請從 repo 內執行本腳本"
}

if ($Global) {
    $target = Join-Path $HOME ".claude\skills\jarvis"
} else {
    $target = Join-Path $repoRoot ".claude\skills\jarvis"
}

if (Test-Path $target) {
    Remove-Item -Recurse -Force -Confirm:$false $target
}
New-Item -ItemType Directory -Force (Split-Path -Parent $target) | Out-Null

# 排除 Python 快取；其餘（SKILL.md、schemas、scripts）整份帶走
robocopy $source $target /E /XD "__pycache__" /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) {
    Write-Error "robocopy 失敗（exit $LASTEXITCODE）"
}

# T-04 起 catalog.json、router-rules.json、diagram-guides/、stage-guides/、
# 四份 schema 搬到兩形態共用的 assets/（repo 根，不再放在 src\jarvis\ 下）。
# 佈署副本（尤其 -Global 裝到別的 repo／使用者家目錄）沒有 repo 可以共讀，
# 所以把 assets/ 一併佈成 target 的手足目錄，維持佈署副本自包含可攜。
$assetsSource = Join-Path $repoRoot "assets"
$assetsTarget = Join-Path $target "assets"
robocopy $assetsSource $assetsTarget /E /XD "__pycache__" /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) {
    Write-Error "robocopy（assets）失敗（exit $LASTEXITCODE）"
}

Write-Host "已佈署：$source -> $target（含 assets/）"

# 成功收尾：用白話告訴使用者下一步能做什麼
Write-Host ""
Write-Host "下一步："
Write-Host "  1. 在 Claude Code 對它說：『我想做一個⋯⋯』就開始。"
if ($Global) {
    Write-Host "  2. 已裝到 ~/.claude/skills/jarvis，所有專案都能用。"
} else {
    Write-Host "  2. 目前只裝進本 repo；要在所有專案用，加 -Global 重跑（bash 版是 --global）。"
}
Write-Host "  3. 想在圖上手繪，一行啟動檢視器（路徑已加引號，含空白也能照抄）："
Write-Host "     python `"$target\scripts\viewer_server.py`" --dossier <卷宗資料夾>"
exit 0
