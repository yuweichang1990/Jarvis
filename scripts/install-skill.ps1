# 把技能套件 src/jarvis/ 佈署到 .claude/skills/jarvis/（開發用）
# 用法：
#   .\scripts\install-skill.ps1            # 佈到本 repo 的 .claude/skills/jarvis（只在本 repo 生效）
#   .\scripts\install-skill.ps1 -Global    # 佈到 ~/.claude/skills/jarvis（所有工作區生效）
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

# 排除 Python 快取；其餘（SKILL.md、schemas、data、stage-guides、scripts）整份帶走
robocopy $source $target /E /XD "__pycache__" /NFL /NDL /NJH /NJS | Out-Null
if ($LASTEXITCODE -ge 8) {
    Write-Error "robocopy 失敗（exit $LASTEXITCODE）"
}

Write-Host "已佈署：$source -> $target"
exit 0
