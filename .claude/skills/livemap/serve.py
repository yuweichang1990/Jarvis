#!/usr/bin/env python3
"""
serve.py — 一鍵把一個專案變成活地圖（解析 → 開本機伺服器 → 開瀏覽器）。

白話：你只要指一個資料夾，這支程式就先呼叫 derive_map 把地圖算出來，
再開一個只跑在你電腦本機的小網站把地圖畫給你看，並自動打開瀏覽器。
全程不連雲端、不需要帳號。

用法：
  python serve.py <專案根目錄> [--port 8765] [--no-derive] [--no-open]
"""
from __future__ import annotations
import argparse, functools, http.server, os, socketserver, subprocess, sys, threading, webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
VIEWER = os.path.join(HERE, "viewer")


def derive(project_root: str):
    print(f"[livemap] 解析中：{project_root}")
    r = subprocess.run([sys.executable, os.path.join(HERE, "derive_map.py"), project_root],
                       cwd=HERE)
    if r.returncode != 0:
        sys.exit(r.returncode)


def serve(port: int, open_browser: bool):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=VIEWER)
    class Q(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    httpd = None
    for p in range(port, port + 12):
        try:
            httpd = Q(("127.0.0.1", p), handler); port = p; break
        except OSError:
            continue
    if httpd is None:
        sys.exit("[livemap] 找不到可用連接埠")
    url = f"http://127.0.0.1:{port}/"
    print(f"[livemap] 活地圖已上線：{url}")
    print("[livemap] 在此視窗按 Ctrl+C 關閉伺服器。")
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[livemap] 已關閉。")


def main():
    ap = argparse.ArgumentParser(description="一鍵活地圖")
    ap.add_argument("root", nargs="?", help="要解析的專案根目錄")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-derive", action="store_true", help="跳過解析，直接服務既有地圖")
    ap.add_argument("--no-open", action="store_true", help="不要自動開瀏覽器")
    args = ap.parse_args()
    if not args.no_derive:
        if not args.root:
            sys.exit("請提供專案根目錄，或加 --no-derive 直接服務既有地圖")
        derive(args.root)
    serve(args.port, not args.no_open)


if __name__ == "__main__":
    main()
