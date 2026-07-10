#!/usr/bin/env bash
# 把技能套件 src/jarvis/ 佈署到 .claude/skills/jarvis/（開發用）
# 用法：
#   ./scripts/install-skill.sh            # 佈到本 repo 的 .claude/skills/jarvis（只在本 repo 生效）
#   ./scripts/install-skill.sh --global   # 佈到 ~/.claude/skills/jarvis（所有專案生效）
#（PowerShell 版 scripts/install-skill.ps1 的對應參數是 -Global，行為相同）
# 原始碼唯一真相源在 src/jarvis/；佈署目標是產物，每次執行整份重建。
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$repo_root/src/jarvis"

if [[ ! -f "$source_dir/SKILL.md" ]]; then
  echo "找不到 $source_dir/SKILL.md——請從 repo 內執行本腳本" >&2
  exit 1
fi

# 「裝到哪」只判斷這一次，存進 is_global——收尾提示沿用同一個變數，不重複推導
is_global=false
if [[ "${1:-}" == "--global" ]]; then
  is_global=true
  target="$HOME/.claude/skills/jarvis"
else
  target="$repo_root/.claude/skills/jarvis"
fi

rm -rf "$target"
mkdir -p "$(dirname "$target")"
# 排除 Python 快取；其餘整份帶走
rsync -a --exclude "__pycache__" "$source_dir/" "$target/" 2>/dev/null \
  || { cp -r "$source_dir" "$target"; find "$target" -type d -name "__pycache__" -exec rm -rf {} +; }

# T-04 起 catalog.json、router-rules.json、diagram-guides/、stage-guides/、
# 四份 schema 搬到兩形態共用的 assets/（repo 根，不再放在 src/jarvis/ 下）。
# 佈署副本（尤其 --global 裝到別的 repo／使用者家目錄）沒有 repo 可以共讀，
# 所以把 assets/ 一併佈成 target 的手足目錄，維持佈署副本自包含可攜。
rsync -a "$repo_root/assets/" "$target/assets/" 2>/dev/null \
  || cp -r "$repo_root/assets" "$target/assets"

echo "已佈署：$source_dir -> $target（含 assets/）"

# 成功收尾：用白話告訴使用者下一步能做什麼
echo ""
echo "下一步："
echo "  1. 在 Claude Code 對它說：『我想做一個⋯⋯』就開始。"
if [[ "$is_global" == true ]]; then
  echo "  2. 已裝到 ~/.claude/skills/jarvis，所有專案都能用。"
else
  echo "  2. 目前只裝進本 repo；要在所有專案用，加 --global 重跑（PowerShell 版是 -Global）。"
fi
echo "  3. 想在圖上手繪，一行啟動檢視器（路徑已加引號，含空白也能照抄）："
echo "     python \"$target/scripts/viewer_server.py\" --dossier <卷宗資料夾>"
