"""圖匯出器（export_diagram）——把 Mermaid 圖（.mmd）匯出成 PNG／SVG 圖片。

白話導讀
--------
卷宗裡的圖是 .mmd 純文字檔，對要貼簡報、README、聊天軟體的人是
「做完了卻帶不走」（易用性測試 6/6 位受測者許願，最高優先）。
本工具用 mmdc（mermaid-cli）真渲染，把 .mmd 變成可以直接貼的圖片檔。

設計原則（與 mmdlint.py 同一套）：
  - fail-closed：mmdc exit 0 但沒寫出檔案 → 仍算失敗；環境沒 mmdc → exit 2。
  - 不修改任何輸入檔；輸出預設放來源旁邊，給 --out 就放指定目錄。
  - Windows：優先用 node_modules/.bin/mmdc.cmd；找不到再退回 npx mmdc。

CLI 用法：
    python src/jarvis/scripts/export_diagram.py <file.mmd 或 卷宗路徑>
        [--format png|svg]   輸出格式，預設 png
        [--out <dir>]        輸出目錄，預設與來源同目錄
        [--scale N]          PNG 清晰度倍率，預設 2（svg 是向量格式，用不到）

    給單一 .mmd 檔 → 匯出那一張。
    給卷宗（資料夾）→ 匯出 diagrams/ 底下全部 .mmd；
                       直接指到裝 .mmd 的資料夾本身也行。

    輸出格式（stdout，每檔一行）：
        <來源>: OK → <輸出路徑>
        <來源>: ERROR <一行錯誤摘要>

    exit 0 → 全部成功
    exit 1 → 至少一檔匯出失敗
    exit 2 → 環境不可用（沒裝 mmdc）、路徑不存在或用法錯誤
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

# repo 根目錄（src/jarvis/scripts/export_diagram.py → 3 層上去）
_REPO_ROOT = Path(__file__).resolve().parents[3]

# 支援的輸出格式與預設值（mmdc 由輸出副檔名決定格式）
SUPPORTED_FORMATS: tuple[str, ...] = ("png", "svg")
DEFAULT_FORMAT: str = "png"
DEFAULT_SCALE: int = 2

# mmdc 渲染逾時秒數（與 mmdlint.py 一致）
_RENDER_TIMEOUT_SECONDS: int = 120

# 錯誤摘要單行長度上限
_SUMMARY_MAX_LEN: int = 300


# ──────────────────────────────────────────────────────────────────────────────
# 內部輔助：尋找 mmdc 可執行路徑
# （與 mmdlint.py 的 _find_mmdc_cmd 同一套邏輯；該檔不在本次可改範圍，
#   為了讓兩支 CLI 各自獨立可執行，這裡保留一份，改法請兩邊同步。）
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

    npx = shutil.which("npx")
    if npx is not None:
        return [npx, "mmdc"]

    raise RuntimeError(
        "找不到 mmdc（mermaid-cli）。\n"
        "請在 repo 根目錄執行：npm install\n"
        "（package.json 已含 @mermaid-js/mermaid-cli ^11）\n"
        "或全域安裝：npm install -g @mermaid-js/mermaid-cli"
    )


def _summarize_failure(stderr: str, stdout: str) -> str:
    """從 mmdc 的輸出裡撈一行有用的錯誤摘要（優先含 error 的行）。"""
    combined = "\n".join(filter(None, [stderr, stdout]))
    lines = [ln.strip() for ln in combined.splitlines() if ln.strip()]
    summary = next(
        (ln for ln in lines if "error" in ln.lower()),
        lines[0] if lines else "mmdc 匯出失敗（無詳細訊息）",
    )
    if len(summary) > _SUMMARY_MAX_LEN:
        summary = summary[: _SUMMARY_MAX_LEN - 3] + "..."
    return summary


# ──────────────────────────────────────────────────────────────────────────────
# 公開 API
# ──────────────────────────────────────────────────────────────────────────────


def collect_sources(path: str | Path) -> list[Path]:
    """把 CLI 收到的路徑解析成要匯出的 .mmd 清單。

    規則：
      - 單一 .mmd 檔 → 只匯那一張。
      - 資料夾（卷宗）→ 優先找 <卷宗>/diagrams/*.mmd；
        沒有 diagrams/ 子目錄時退回資料夾本身的 *.mmd
        （方便直接指到 diagrams/ 資料夾）。

    Raises:
        ValueError: 路徑不存在、單檔不是 .mmd、或資料夾裡一張圖都沒有
                    （fail-closed，不默默匯出 0 張）。
    """
    p = Path(path)

    if not p.exists():
        raise ValueError(f"路徑不存在：{p}")

    if p.is_file():
        if p.suffix.lower() != ".mmd":
            raise ValueError(f"單檔匯出只接受 .mmd 檔，收到：{p}")
        return [p]

    if p.is_dir():
        diagrams_dir = p / "diagrams"
        search_dir = diagrams_dir if diagrams_dir.is_dir() else p
        sources = sorted(search_dir.glob("*.mmd"))
        if not sources:
            raise ValueError(
                f"找不到任何 .mmd 圖檔（找過：{search_dir}）。"
                "請確認這是卷宗路徑（底下要有 diagrams/*.mmd）或直接給 .mmd 檔。"
            )
        return sources

    raise ValueError(f"路徑不是檔案也不是資料夾：{p}")


def export_one(
    src: str | Path,
    fmt: str = DEFAULT_FORMAT,
    out_dir: str | Path | None = None,
    scale: int = DEFAULT_SCALE,
    mmdc_cmd: Optional[list[str]] = None,
) -> dict:
    """把單一 .mmd 匯出成圖片檔。

    Args:
        src:      來源 .mmd 檔路徑。
        fmt:      輸出格式，"png" 或 "svg"（mmdc 由輸出副檔名決定格式）。
        out_dir:  輸出目錄；None → 與來源同目錄。不存在時會自動建立。
        scale:    PNG 清晰度倍率（mmdc 的 -s）；svg 用不到、不會傳。
        mmdc_cmd: 自訂 mmdc 指令清單（測試時注入假 mmdc）；None → 自動尋找。

    Returns:
        {"ok": bool, "output": Path | None, "error": str | None}
        ok=True  → 匯出成功，output 是產出的圖片路徑。
        ok=False → error 是一行白話摘要。

    Raises:
        RuntimeError: mmdc_cmd=None 且環境找不到 mmdc 時。
    """
    src_p = Path(src)

    if fmt not in SUPPORTED_FORMATS:
        return {"ok": False, "output": None, "error": f"不支援的格式：{fmt!r}（只支援 png／svg）"}
    if scale < 1:
        return {"ok": False, "output": None, "error": f"--scale 必須是正整數，收到：{scale}"}

    out_dir_p = Path(out_dir) if out_dir is not None else src_p.parent
    try:
        out_dir_p.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return {"ok": False, "output": None, "error": f"無法建立輸出目錄 {out_dir_p}：{exc}"}

    out_path = out_dir_p / f"{src_p.stem}.{fmt}"

    # fail-closed 關鍵設計：先渲染到「暫存檔名」，驗證非空後才搬正（rename）。
    # 直接渲染到正式檔名有兩個洞（審查時實測打穿過）：
    #   1. 上次匯出成功的舊檔還在 → mmdc 靜默失敗（exit 0 沒寫檔）時，
    #      「檔案存在且非空」會被舊檔騙過，誤報 OK、指著過期的舊圖。
    #   2. 渲染中途失敗 → 半寫的壞檔直接蓋掉上次的好圖。
    # 暫存檔名保留 .png/.svg 結尾（mmdc 靠輸出副檔名決定格式），帶 pid 防撞。
    tmp_path = out_dir_p / f"{src_p.stem}.tmp-{os.getpid()}.{fmt}"

    def _discard_tmp() -> None:
        """清掉暫存輸出（半成品不留在使用者目錄）。"""
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass  # 清不掉頂多留一個 .tmp-* 檔，不影響正式輸出的正確性

    cmd_prefix = mmdc_cmd if mmdc_cmd is not None else _find_mmdc_cmd()
    cmd = cmd_prefix + ["-i", str(src_p), "-o", str(tmp_path)]
    if fmt == "png":
        # -s = scale：把點陣圖放大 N 倍渲染，貼簡報才不會糊
        cmd += ["-s", str(scale)]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=_RENDER_TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        _discard_tmp()
        return {
            "ok": False,
            "output": None,
            "error": f"mmdc 渲染逾時（超過 {_RENDER_TIMEOUT_SECONDS} 秒）",
        }
    except OSError as exc:
        _discard_tmp()
        return {"ok": False, "output": None, "error": f"mmdc 啟動失敗：{exc}"}

    # fail-closed：exit 0 還不夠，暫存檔要真的寫出來而且非空，才搬到正式檔名
    if proc.returncode == 0 and tmp_path.exists() and tmp_path.stat().st_size > 0:
        try:
            os.replace(tmp_path, out_path)  # 同目錄搬正，Windows 也是原子覆蓋
        except OSError as exc:
            _discard_tmp()
            return {
                "ok": False,
                "output": None,
                "error": f"渲染成功但無法寫入輸出檔 {out_path}：{exc}",
            }
        return {"ok": True, "output": out_path, "error": None}

    _discard_tmp()
    if proc.returncode == 0:
        return {
            "ok": False,
            "output": None,
            "error": f"mmdc 回報成功但沒有產出檔案：{out_path}",
        }

    return {"ok": False, "output": None, "error": _summarize_failure(proc.stderr, proc.stdout)}


# ──────────────────────────────────────────────────────────────────────────────
# CLI 進入點
# ──────────────────────────────────────────────────────────────────────────────


def _build_parser() -> argparse.ArgumentParser:
    """組出 CLI 參數解析器（獨立函式方便測試與 --help）。"""
    parser = argparse.ArgumentParser(
        prog="export_diagram",
        description="把 Mermaid 圖（.mmd）匯出成 PNG／SVG 圖片。"
        "給單一 .mmd 檔匯一張；給卷宗路徑匯出 diagrams/ 全部。",
    )
    parser.add_argument("path", help=".mmd 檔或卷宗資料夾路徑")
    parser.add_argument(
        "--format",
        dest="fmt",
        choices=list(SUPPORTED_FORMATS),
        default=DEFAULT_FORMAT,
        help=f"輸出格式（預設 {DEFAULT_FORMAT}）",
    )
    parser.add_argument(
        "--out",
        default=None,
        help="輸出目錄（預設與來源同目錄；不存在會自動建立）",
    )
    parser.add_argument(
        "--scale",
        type=int,
        default=DEFAULT_SCALE,
        help=f"PNG 清晰度倍率（預設 {DEFAULT_SCALE}；svg 不適用）",
    )
    return parser


def _main(argv: list[str] | None = None) -> int:
    """CLI 主函式；回傳 exit code（0/1/2）。"""
    # Windows 主控台 cp950 → 強制 UTF-8，才能正確印出中文路徑與錯誤訊息
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")

    # ── 解析參數（argparse 的用法錯誤 → exit 2）───────────────────────────
    parser = _build_parser()
    try:
        args = parser.parse_args(sys.argv[1:] if argv is None else list(argv))
    except SystemExit as exc:
        # argparse 印完錯誤訊息後 raise SystemExit；統一轉成回傳值
        code = exc.code if isinstance(exc.code, int) else 2
        return code if code != 0 else 0  # --help 是 0，其餘用法錯誤是 2

    if args.scale < 1:
        print(f"用法錯誤：--scale 必須是正整數，收到 {args.scale}", file=sys.stderr)
        return 2

    # ── 解析輸入路徑（不存在／空卷宗 → exit 2）────────────────────────────
    try:
        sources = collect_sources(args.path)
    except ValueError as exc:
        print(f"輸入錯誤：{exc}", file=sys.stderr)
        return 2

    # ── 找 mmdc（環境不可用 → exit 2，訊息講人話：怎麼裝）──────────────────
    try:
        mmdc_cmd = _find_mmdc_cmd()
    except RuntimeError as exc:
        print(f"環境錯誤：{exc}", file=sys.stderr)
        return 2

    # ── 逐檔匯出：成功一行 OK，失敗一行 ERROR，最後統一決定 exit code ─────
    any_fail = False
    for src in sources:
        result = export_one(
            src, fmt=args.fmt, out_dir=args.out, scale=args.scale, mmdc_cmd=mmdc_cmd
        )
        if result["ok"]:
            print(f"{src}: OK → {result['output']}")
        else:
            print(f"{src}: ERROR {result['error']}")
            any_fail = True

    return 1 if any_fail else 0


if __name__ == "__main__":
    sys.exit(_main())
