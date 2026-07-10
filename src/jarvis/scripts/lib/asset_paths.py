"""兩形態共用資產目錄（assets/）的定位器。

背景：T-04 把 catalog.json、router-rules.json、diagram-guides/、
stage-guides/ 與四份 schema 從 src/jarvis/ 搬到 repo 根目錄的 assets/，
供 Python 技能形態與 TypeScript app 形態共讀、不再各留副本。

技能形態的程式實際有兩種執行位置，兩者到 assets/ 的相對層數不同：
- monorepo 原始碼樹：src/jarvis/scripts/ 往上 3 層是 repo 根的 assets/。
- 佈署副本（scripts/install-skill.sh／.ps1 產生的 .claude/skills/jarvis/
  或 ~/.claude/skills/jarvis/；SKILL.md 的 $SKILL 即指這裡）：
  install-skill 會把 assets/ 一併佈成與 scripts/ 同層的手足目錄，往上 1 層即是。

寫死其中一種層數會讓另一種執行位置找不到資料，所以用「從腳本自身目錄往上找
第一層含 assets/ 子目錄的祖先」取代寫死的 parents[N] 索引。
"""
from __future__ import annotations

from pathlib import Path

# 由上而下嘗試的層數上限；6 層足夠涵蓋 monorepo 樹與佈署副本兩種已知佈局，
# 也不至於不小心走到使用者家目錄以外的地方。
_MAX_SEARCH_LEVELS = 6


def find_assets_dir(start: Path) -> Path:
    """從 start（通常是某腳本自身所在的 scripts/ 目錄）往上找 assets/。

    找到就回傳該 assets/ 路徑；往上找到頂（或超過層數上限）都沒找到時，
    回傳「monorepo 佈局」的猜測路徑（往上 3 層）——不在這裡拋例外，
    讓呼叫端既有的檔案讀取（fail-closed，例如 SchemaValidationError／
    RouterRuleError）照舊在真的讀不到檔案時才報錯，錯誤訊息維持既有格式。
    """
    current = start.resolve()
    for _ in range(_MAX_SEARCH_LEVELS):
        candidate = current / "assets"
        if candidate.is_dir():
            return candidate
        parent = current.parent
        if parent == current:  # 已到檔案系統根，無法再往上
            break
        current = parent

    # 找不到：回退成 monorepo 樹的預期位置（scripts/ 往上 3 層），
    # 讓後續讀檔失敗訊息至少指向一個看得懂、可除錯的路徑。
    fallback = start.resolve()
    for _ in range(3):
        fallback = fallback.parent
    return fallback / "assets"
