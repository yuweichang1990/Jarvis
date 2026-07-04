"""C-06 Mermaid 語法檢查器（mmdlint）。

透過 mmdc（mermaid-cli）真渲染檢驗 .mmd 語法——
能畫出 SVG 即視為語法正確；失敗則回報單行錯誤摘要。

設計原則：
  - fail-closed：找不到 mmdc → CLI exit 2；無輸入 → exit 2。
  - 不修改任何輸入檔。
  - Windows：優先用 node_modules/.bin/mmdc.cmd；Unix：node_modules/.bin/mmdc。
  - 找不到本地 mmdc 再退回 npx mmdc；兩者皆無 → 環境錯誤。

CLI 用法：
    python src/jarvis/scripts/mmdlint.py <file1.mmd> [file2.mmd ...]
    支援 glob 樣式（Windows shell 不自動展開 *，本腳本自行處理）。

    輸出格式（stdout，每檔一行）：
        <path>: OK
        <path>: ERROR <一行錯誤摘要>

    exit 0  → 全部通過
    exit 1  → 至少一檔失敗
    exit 2  → 環境不可用（找不到 mmdc）或無輸入檔
"""
from __future__ import annotations

import glob as _glob
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Optional

# repo 根目錄（src/jarvis/scripts/mmdlint.py → 3 層上去）
_REPO_ROOT = Path(__file__).resolve().parents[3]


# ──────────────────────────────────────────────────────────────────────────────
# 內部輔助：尋找 mmdc 可執行路徑
# ──────────────────────────────────────────────────────────────────────────────


def _find_mmdc_cmd() -> list[str]:
    """尋找 mmdc 可執行路徑，回傳可直接傳給 subprocess 的清單。

    優先順序：
    1. repo 根目錄的 node_modules/.bin/mmdc.cmd（Windows）或 mmdc（Unix）
    2. npx mmdc（系統全域 npx 存在時）

    兩者皆無 → raise RuntimeError（環境錯誤；由 CLI 轉成 exit 2）。
    """
    is_windows = sys.platform == "win32"
    local_bin = "mmdc.cmd" if is_windows else "mmdc"
    local_mmdc = _REPO_ROOT / "node_modules" / ".bin" / local_bin

    if local_mmdc.exists():
        return [str(local_mmdc)]

    # 退回 npx mmdc
    npx = shutil.which("npx")
    if npx is not None:
        return [npx, "mmdc"]

    raise RuntimeError(
        "找不到 mmdc（mermaid-cli）。\n"
        "請在 repo 根目錄執行：npm install\n"
        "（package.json 已含 @mermaid-js/mermaid-cli ^11）\n"
        "或全域安裝：npm install -g @mermaid-js/mermaid-cli"
    )


# ──────────────────────────────────────────────────────────────────────────────
# 公開 API
# ──────────────────────────────────────────────────────────────────────────────


def lint_mmd(path: str | Path, mmdc_cmd: list[str] | None = None) -> dict:
    """以 mmdc 真渲染檢驗單一 .mmd 檔語法。

    Args:
        path:     要檢查的 .mmd 檔路徑（字串或 Path）。
        mmdc_cmd: 自訂 mmdc 指令清單（例如測試時注入假 mmdc）；
                  None 時自動從 node_modules 或 npx 尋找。

    Returns:
        {"ok": bool, "error": str | None}
        ok=True, error=None  → 語法正確（mmdc exit 0 且 SVG 存在）
        ok=False, error=<str> → 語法錯誤或環境問題（error 是一行摘要）

    Raises:
        RuntimeError: mmdc_cmd=None 且環境找不到 mmdc 時
                      （呼叫端若不想讓例外冒出，請先確認環境或傳入 mmdc_cmd）。
    """
    p = Path(path)

    # 檔案不存在：直接回傳，不用啟動 mmdc
    if not p.exists():
        return {"ok": False, "error": f"檔案不存在：{p}"}
    if not p.is_file():
        return {"ok": False, "error": f"路徑不是一般檔案：{p}"}

    # 決定用哪個 mmdc 指令
    cmd_prefix = mmdc_cmd if mmdc_cmd is not None else _find_mmdc_cmd()

    # 渲染到暫存目錄的 SVG；成功 = exit 0 且 SVG 確實存在
    with tempfile.TemporaryDirectory() as tmp:
        out_svg = Path(tmp) / "out.svg"

        # BOM 剝除（Windows 編碼鏈掃蕩，易用性場次 6 #4）：
        # PowerShell 的 Out-File -Encoding utf8 會在檔頭寫 BOM，交給 mmdc 會被
        # 當成內容而解析失敗。發現 BOM 就把「剝掉 BOM 的複本」寫進暫存目錄、
        # 改餵複本給 mmdc；輸入檔本身一個位元組都不動（不修改任何輸入檔）。
        input_path = p
        try:
            raw = p.read_bytes()
        except OSError as exc:
            return {"ok": False, "error": f"讀取失敗：{exc}"}
        if raw.startswith(b"\xef\xbb\xbf"):
            stripped = Path(tmp) / f"bom-stripped-{p.name}"
            stripped.write_bytes(raw[3:])
            input_path = stripped

        cmd = cmd_prefix + ["-i", str(input_path), "-o", str(out_svg)]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
            )
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "mmdc 渲染逾時（超過 120 秒）"}
        except (OSError, FileNotFoundError) as exc:
            return {"ok": False, "error": f"mmdc 啟動失敗：{exc}"}

        # 成功條件：exit 0 且 SVG 檔案確實被寫出
        if proc.returncode == 0 and out_svg.exists():
            return {"ok": True, "error": None}

        # 失敗 → 從 stderr 與 stdout 提取第一行有用的錯誤訊息
        combined = "\n".join(filter(None, [proc.stderr, proc.stdout]))
        lines = [ln.strip() for ln in combined.splitlines() if ln.strip()]

        # 優先找含 "error" 或 "Error" 的行，否則取第一行
        summary = next(
            (ln for ln in lines if "error" in ln.lower()),
            lines[0] if lines else "mmdc 渲染失敗（無詳細訊息）",
        )
        # 截短到 300 字元，避免單行過長
        if len(summary) > 300:
            summary = summary[:297] + "..."

        return {"ok": False, "error": summary}


# ──────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ──────────────────────────────────────────────────────────────────────────────


def _main(argv: list[str] | None = None) -> int:
    """CLI 主函式；回傳 exit code（0/1/2）。"""
    # Windows 主控台 cp950 → 強制 UTF-8，才能正確印出中文路徑與錯誤訊息
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    raw_args: list[str] = sys.argv[1:] if argv is None else list(argv)

    # ── 找 mmdc（環境不可用 → exit 2）──────────────────────────────────────
    try:
        mmdc_cmd = _find_mmdc_cmd()
    except RuntimeError as exc:
        print(f"環境錯誤：{exc}", file=sys.stderr)
        return 2

    # ── 展開輸入引數（支援 glob，Windows shell 不自動展開）──────────────────
    paths: list[Path] = []
    for arg in raw_args:
        if any(c in arg for c in ("*", "?", "[")):
            # 含萬用字元 → 以 glob 展開
            matched = sorted(_glob.glob(arg, recursive=True))
            if matched:
                paths.extend(Path(m) for m in matched)
            else:
                # 找不到相符檔案：當作字面路徑（lint_mmd 會回 "不存在" 錯誤）
                paths.append(Path(arg))
        else:
            paths.append(Path(arg))

    # 無輸入 → exit 2
    if not paths:
        print(
            "用法：python src/jarvis/scripts/mmdlint.py <file1.mmd> [file2.mmd ...]\n"
            "  支援 glob 樣式，例如：diagrams/*.mmd\n"
            "  全過 exit 0；任一失敗 exit 1；環境不可用或無輸入 exit 2",
            file=sys.stderr,
        )
        return 2

    # ── 逐檔檢查，蒐集結果 ─────────────────────────────────────────────────
    any_fail = False
    for p in paths:
        result = lint_mmd(p, mmdc_cmd=mmdc_cmd)
        if result["ok"]:
            print(f"{p}: OK")
        else:
            print(f"{p}: ERROR {result['error']}")
            any_fail = True

    return 1 if any_fail else 0


if __name__ == "__main__":
    sys.exit(_main())
