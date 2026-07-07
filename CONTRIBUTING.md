# 貢獻指南（Contributing）

- 安裝測試環境：`pip install -r requirements-dev.txt`；要跑真渲染／E2E 測試才需要 `npm install`。
- 快速測試（不需要 node）：`python -m pytest -m "not slow"`。
- 完整測試：`python -m pytest`（含 mmdc 真渲染的慢測試）＋ `npm run test:e2e`（開發路徑）＋ `npm run test:e2e:deployed`（佈署路徑）。
- 規則一句話：測試保持全綠才交，commit 訊息用 conventional commits（`feat:`／`fix:`／`docs:`⋯）。
- 決策紀錄：產品與流程決策在 `docs/decisions/`，架構決策（ADR）在 `spec/09-architecture-decisions.md`。

---

- Setup: `pip install -r requirements-dev.txt`; run `npm install` only if you need the rendering / E2E tests.
- Quick tests (no node required): `python -m pytest -m "not slow"`.
- Full suite: `python -m pytest` (includes slow mmdc true-render tests), plus `npm run test:e2e` (dev path) and `npm run test:e2e:deployed` (deployed path).
- One-line rules: keep tests green before handing off; use conventional commits (`feat:` / `fix:` / `docs:` ...).
- Decision records: product/process decisions live in `docs/decisions/`; architecture decisions (ADR) in `spec/09-architecture-decisions.md`.
