# 元件圖（component）

## 何時畫

當 `arch_design` 階段使用者想談「系統內部有哪些獨立的元件、它們的邊界在哪、彼此怎麼協作」（`intentCategory = dependency` 或 `structure`）——也就是「比架構總覽再細一層的模組切法」——就可以畫這張圖。元件圖讓「哪些東西該被獨立出來、哪些東西的耦合度太高」這些討論有具體的畫面。

## 骨架範本

以下用「鄰里工具共享」貫穿範例：前端、後端各服務、資料層三個群組的元件分配與接口。

```mermaid
flowchart TD
    subgraph Frontend["前端（行動 App）"]
        SearchUI["搜尋介面"]
        BookingUI["預約介面"]
    end
    subgraph Backend["後端服務"]
        MatchSvc["媒合服務"]
        BookingSvc["預約服務"]
        NotifySvc["通知服務"]
    end
    subgraph DataLayer["資料層"]
        UserDB["使用者資料庫"]
        ItemDB["工具資料庫"]
        BookingDB["預約資料庫"]
    end

    SearchUI --> MatchSvc
    BookingUI --> BookingSvc
    MatchSvc --> ItemDB
    MatchSvc --> UserDB
    BookingSvc --> BookingDB
    BookingSvc --> NotifySvc
```

## 填圖規則

1. **元件名稱用使用者原話**：方框的名稱直接抄使用者說的詞（例如「搜尋介面」而非 `SearchComponent`）；若有對應的設計模式（例如 Facade、Adapter），寫在卷宗括號裡，不要直接放進對話的圖名裡。
2. **用 subgraph 圈出群組**：前端／後端／資料層等大分類用 `subgraph` 包起來，讓邊界一眼看清楚。
3. **最少圖原則**：只畫對話中已確認的元件；推測性的元件先標「（待釐清）」，不要自己補整個系統。
4. **不跳到實作細節**：元件名寫「媒合服務」而非「Elasticsearch-based MatchingService」；技術細節等更深入討論後再補。
5. **缺資料標待釐清**：元件間的依賴關係若對話沒說清楚，在連線旁括號補「（待釐清）」。
6. **必帶標題與圖例**：整張圖一定要有標題，格式為「圖型名：主題」（例如「橋接圖：全家記帳 App」）；用到非自明的記號（虛線、顏色、特殊框）時，附一則最小圖例說明它代表什麼（例如虛線＝規劃中）。

## 近似註記

無——原生型別畫得準
