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
