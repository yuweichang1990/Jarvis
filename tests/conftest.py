"""測試共用設定：把 src/jarvis/scripts 加進匯入路徑。

決定性腳本以「直接執行檔案」為公開介面（python src/jarvis/scripts/<x>.py），
測試則直接 import 模組（import router / from lib.schema import validate）。
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "src" / "jarvis" / "scripts"

if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))
