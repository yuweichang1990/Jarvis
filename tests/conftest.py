"""測試共用設定：把 src/jarvis/scripts 加進匯入路徑，並放跨檔共用的 fixture。

決定性腳本以「直接執行檔案」為公開介面（python src/jarvis/scripts/<x>.py），
測試則直接 import 模組（import router / from lib.schema import validate）。
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = REPO_ROOT / "src" / "jarvis" / "scripts"

if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

# 供 test_viewer_server.py／test_viewer_server_security.py 共用的 dossier fixture
from viewer_helpers import BRIDGE_MMD  # noqa: E402  （需先完成上面的 sys.path 設定）

_EXTRA_MMD = "flowchart TD\n  a[只存在於檔案系統，不在 manifest]\n"


@pytest.fixture
def dossier(tmp_path: Path) -> Path:
    """建立一份最小卷宗：一張登記在案的 bridge 圖 ＋ 一張只在檔案系統的孤兒圖。"""
    d = tmp_path / "demo"
    (d / "diagrams").mkdir(parents=True)
    (d / ".design").mkdir(parents=True)

    (d / "diagrams" / "00-bridge.mmd").write_text(BRIDGE_MMD, encoding="utf-8")
    (d / "diagrams" / "extra.mmd").write_text(_EXTRA_MMD, encoding="utf-8")

    manifest = {
        "diagrams/00-bridge.mmd": {
            "catalogId": "bridge",
            "name": "開場橋接圖",
            "approxNote": "無原生橋接圖型別，以 4 欄 flowchart 近似",
        }
    }
    (d / ".design" / "diagrams.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return d
