# 7 · 部署視圖（Deployment View）

## 白話導讀

這章講「這東西實際裝在哪、以什麼形態跑」。它不是獨立伺服器，而是**住在使用者機器上的 AI 助理裡**（首站是 Claude Code，但不綁死它，見 C-1）；P0 是一個 Skill，最終（P5）演進成會主動提議畫圖的 MCP。

## 7.1 部署形態（P0：Skill）

```mermaid
flowchart TB
  subgraph dev["使用者本機"]
    subgraph ccnode["Claude Code (宿主進程)"]
      skill["設計共探器 Skill<br/>(一次互動＝一個 LLM turn)"]
    end
    fs["檔案系統<br/>工作區/設計卷宗"]
    prev["Mermaid 原生預覽 (唯讀)"]
    subgraph viewernode["自製檢視器 (P2.5,本機)"]
      overlay["手繪覆蓋層＋getBBox＋format 鈕"]
    end
  end
  cloud["Anthropic LLM API"]

  skill -->|讀寫 .md/.mmd| fs
  fs --> prev
  fs --> overlay
  skill -.->|模型推論| cloud
  overlay -->|新 .mmd| fs
```

> 註：本圖以 `flowchart` 近似呈現部署（deployment）。

## 7.2 部署節點說明

| 節點 | 形態 | 階段 |
|---|---|---|
| **Claude Code 宿主** | 使用者本機進程；Skill 在其中以單一 LLM turn 運行 | P0→ |
| **檔案系統** | 本機工作區；卷宗即檔案，可用 git 版控 | P0→ |
| **Mermaid 原生預覽** | Claude Code 內建、唯讀 | P0→（純讀圖） |
| **自製檢視器** | 本機輕量檢視器（瀏覽器／webview），加手繪覆蓋層 | P2.5（互動才開） |
| **LLM API** | 雲端推論 | P0→ |

## 7.3 演進：Skill → MCP（P5）

P0–P3 是被動 Skill（使用者呼叫才動）。P5 改寫為 **MCP**，帶來兩件部署層面的改變：

1. **主動提議**：Claude 在對話中可主動說「要不要幫你畫這張？」，不必使用者先召喚。
2. **兩段式串流**：先給不靠 LLM 的快回饋（路由器選圖、覆述），真正生成走背景串流——這需要 MCP 才有的獨立通道，故受約束 C-1 限制延到此階段（見 ADR-7）。

> 部署上的安全底座（清洗通道接齊所有 LLM 通道）在 P3 完成，早於 MCP 化。

## 7.4 檢視器本機服務的安全註記（2026-07-04 增補；2026-07-08 修訂比對規則）

自製檢視器是一個會**寫檔**的本機 HTTP 服務（`POST /api/format` 改寫卷宗），光綁 127.0.0.1 不夠——使用者開著檢視器時，瀏覽器裡的其他網頁仍可能跨站對本機端口發請求（drive-by CSRF）。防護要求（所有請求走統一入口檢查，不靠各處理器各自記得）：

- **Host 標頭檢查（所有請求）**：主機名必須是本機（`127.0.0.1`、`localhost` 或 `[::1]`），比對**不分大小寫、不驗埠號**——擋 DNS rebinding 只需要主機名（攻擊靠的是假網域名），驗埠號對防禦沒有貢獻，反而誤殺 ssh 轉發埠、IDE 自動轉埠、預設埠 80 省略 `:80` 這些正當用法。
- **Origin 標頭檢查（會寫檔的動詞，即 GET/HEAD 以外）**：存在時，主機名必須是本機**且埠號必須等於這次請求 Host 標頭的埠號**（兩邊沒寫埠號就依慣例補預設），否則 403。埠號要驗的原因：Host 驗的是「請求送去哪」（fetch 偽造不了），Origin 才是唯一驗「誰發的」的機制——只驗主機名會讓「本機別的埠上的網頁」（例如埠 3000 的 dev server 載到惡意 JS）代發改寫；綁「與請求入口同埠」則轉發埠情境（ssh -L、IDE 轉埠）天生同埠不誤殺。瀏覽器跨站 fetch 必帶 Origin，無 Origin 的本機工具（curl）放行。唯讀的 GET 不驗 Origin——同源政策本來就讓外部網頁讀不到回應（本服務不送 CORS 標頭），Host 檢查又擋了 rebinding。
- 渲染端 `securityLevel` 維持 strict（標籤 HTML 消毒，防卷宗內容反打檢視器）。
