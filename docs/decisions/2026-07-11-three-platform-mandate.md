# 三平台指示：支援 Windows／Android／iOS，共用部分盡量抽出

## 背景

app v1 機器側收工後（2026-07-11），產品擁有者詢問 T-29 與 T-30 進度時追加指示：讓系統支援 Windows、Android、iOS 三種作業系統，仔細規劃架構、盡可能把可共用的部分抽出來；規劃先經一名 reviewer 審查，通過後派 subagent 實作，途中設檢查點由 fable 級稽核員監督是否走偏。同日追加：額度足夠，實作也用 fable 級 subagent。

## 決定

1. Android 殼從 v2（FR-30）**提前到本波**實作；Windows 桌面成為**新的正式目標平台**（原文件僅視 Windows 為開發機）。
2. 架構走「平台移植層」：平台差異全部收進 `packages/app/src/platform/` 的 ports 與 adapters，共用層（core 與 app 上層）零平台判斷；Windows 殼選型另立 ADR-15。
3. 開發流程照指示執行：規劃 → reviewer 審查 → fable 級 subagent 實作 → 波次檢查點 fable 稽核。規劃本體見 docs/devplan-crossplatform-v1/PLAN.md。

## 理由

擁有者直接指示（產品方向的拍板權在擁有者）。工程上此時機合理：v1 機器側全綠是安全的重構基準；偵察亦發現原生路徑本來就是 stub（連 iOS 都未真正接線）、Capacitor 版本分裂（shell 7 對 app 8）與 CI 未跑 TS 三筆債，藉本波一併清償。
