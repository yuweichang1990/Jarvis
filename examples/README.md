# examples——範例卷宗

> **For English readers**: This folder contains a complete sample design dossier ("family expense app") produced by the real jarvis pipeline, not hand-placed files.
> Start with `expense-app/intent.md` (why & what), then `expense-app/architecture.md` (how), then the diagrams in `expense-app/diagrams/`.
> Regenerate it yourself with the one-line command at the bottom of this page.

## 這是什麼

`expense-app/` 是一份完整的**設計卷宗**（design dossier）範例——題目是「家庭記帳 App」。

所謂卷宗，就是 jarvis 陪你聊完一場設計對談後留下的整包產出：一份講「為什麼做、給誰用」的意圖文件、一份講「怎麼組起來」的架構文件、幾張標準設計圖，加上給程式讀的會談狀態。這份範例讓你在還沒開始自己的對談前，先看到「聊完會拿到什麼」。

這包檔案**不是手擺的**：它是把 `update.json`（一場對談沉澱出來的結論）餵給真正的卷宗寫入器（`dossier.py`）生成的，索引與 `.design/` 都是管線自動長出來的。你自己跑一次，會得到一模一樣的結果。

## 每個檔案給誰看

| 檔案 | 給誰看 | 內容 |
|---|---|---|
| `expense-app/intent.md` | 所有人 | 白話敘事：誰、什麼痛、情境、系統要能做到什麼；末尾附三類卡片（意圖／流程／價值假設）。價值假設誠實標「假設」，沒問清的標「待釐清」 |
| `expense-app/architecture.md` | 想知道「怎麼做」的人 | 系統三大塊與資料骨架的白話說明；末尾附「決定與取捨」和「未回應質詰」（還沒想清楚的事誠實掛著，不藏） |
| `expense-app/diagrams/*.mmd` | 會看圖的人 | 三張 Mermaid 圖：開場橋接圖（目標→意圖→情境→能力）、ER 圖（資料骨架）、架構總覽（模組怎麼組） |
| `expense-app/diagrams/*.png` | 要貼簡報、貼聊天室的人 | 由 `.mmd` 匯出的圖片，直接拖走就能用 |
| `expense-app/README.md` | 迷路的人 | 卷宗索引（管線自動生成），列出所有文件與圖表 |
| `expense-app/update.json` | 想自己跑一次管線的人 | 餵給寫入器的原始輸入——一場對談沉澱出的全部結論 |
| `expense-app/.design/` | 程式 | 會談狀態（`session.json`，過 schema 驗證）與圖表清單（`diagrams.json`），下一輪對談從這裡還原 |

## 你自己跑一次

在 repo 根目錄執行這一行，就會在 `out/expense-app/`（不入庫的暫存區）長出同一份卷宗：

```
python src/jarvis/scripts/dossier.py write --dossier out/expense-app --update examples/expense-app/update.json
```

想把某張圖匯成可以帶走的圖片（PNG），再加這一行（需先 `npm install` 裝好 mermaid-cli）：

```
python src/jarvis/scripts/export_diagram.py examples/expense-app/diagrams/00-bridge.mmd
```
