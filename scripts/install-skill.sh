#!/usr/bin/env bash
# 把技能套件 src/jarvis/ 佈署到 .claude/skills/jarvis/（開發用）
# 用法：
#   ./scripts/install-skill.sh            # 佈到本 repo 的 .claude/skills/jarvis
#   ./scripts/install-skill.sh --global   # 佈到 ~/.claude/skills/jarvis
# 原始碼唯一真相源在 src/jarvis/；佈署目標是產物，每次執行整份重建。
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$repo_root/src/jarvis"

if [[ ! -f "$source_dir/SKILL.md" ]]; then
  echo "找不到 $source_dir/SKILL.md——請從 repo 內執行本腳本" >&2
  exit 1
fi

if [[ "${1:-}" == "--global" ]]; then
  target="$HOME/.claude/skills/jarvis"
else
  target="$repo_root/.claude/skills/jarvis"
fi

rm -rf "$target"
mkdir -p "$(dirname "$target")"
# 排除 Python 快取；其餘整份帶走
rsync -a --exclude "__pycache__" "$source_dir/" "$target/" 2>/dev/null \
  || { cp -r "$source_dir" "$target"; find "$target" -type d -name "__pycache__" -exec rm -rf {} +; }

echo "已佈署：$source_dir -> $target"
