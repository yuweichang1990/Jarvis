#!/usr/bin/env python3
"""
summon.py — 把「召喚目標」推給正在看的活地圖（寫 focus.json，檢視器會 live 聚焦）。

白話：當你對 Claude 說「把登入那塊叫出來」，Claude 找出對應的模組後，就呼叫
這支程式，地圖會自動平移、放大、把那塊高亮起來。

用法：
  python summon.py <nodeId> [--query "原始那句話"] [--match "命中的檔案或符號"]
若不確定 nodeId，可加 --resolve 用一句話去 search-index 比對：
  python summon.py --resolve "登入"
"""
from __future__ import annotations
import argparse, json, os, time

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "viewer", "data")


def resolve(query: str):
    idx_path = os.path.join(DATA, "search-index.json")
    if not os.path.exists(idx_path):
        return None
    idx = json.load(open(idx_path, encoding="utf-8"))
    q = query.strip().lower()
    best, best_s = None, 0
    for e in idx.get("entries", []):
        label = (e.get("label") or "").lower(); path = (e.get("path") or "").lower()
        s = 100 if label == q else 82 if label.startswith(q) else 64 if q in label \
            else 44 if q in path else 0
        if s and e.get("type") == "package": s += 20
        if s > best_s: best, best_s = e, s
    return best


def write_focus(node_id: str, query: str | None, match: str | None):
    os.makedirs(DATA, exist_ok=True)
    obj = {"nodeId": node_id, "query": query, "matchLabel": match,
           "ts": int(time.time() * 1000)}
    with open(os.path.join(DATA, "focus.json"), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False)
    print(f"[livemap] 已召喚 → {node_id}" + (f"（{match}）" if match else ""))


def main():
    ap = argparse.ArgumentParser(description="召喚到活地圖")
    ap.add_argument("nodeId", nargs="?", help="要聚焦的模組 id")
    ap.add_argument("--query", default=None)
    ap.add_argument("--match", default=None)
    ap.add_argument("--resolve", default=None, help="用一句話比對 search-index 找出 nodeId")
    args = ap.parse_args()

    node_id, match = args.nodeId, args.match
    query = args.query or args.resolve
    if args.resolve and not node_id:
        hit = resolve(args.resolve)
        if not hit:
            print(f"[livemap] 找不到「{args.resolve}」對應的模組（誠實回報）"); return
        node_id = hit.get("nodeId") or hit.get("id")
        match = match or (hit.get("path") if hit.get("type") != "package" else hit.get("label"))
    if not node_id:
        ap.error("請給 nodeId，或用 --resolve <一句話>")
    write_focus(node_id, query, match)


if __name__ == "__main__":
    main()
