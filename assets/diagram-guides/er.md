# ER 圖（er）

## 何時畫

當 `arch_design` 階段使用者想談「系統要存哪些資料、它們之間有什麼關係」（`intentCategory = data`）——也就是「資料的骨架長什麼樣」——就可以畫這張圖。ER 圖讓「誰擁有什麼、誰跟誰有關係、一對多還是多對多」這些問題變得清晰可討論。

## 骨架範本

以下用「鄰里工具共享」貫穿範例：四個核心實體——使用者（User）、工具（Item）、預約（Booking）、評價（Review）——以及它們的關係。

```mermaid
erDiagram
    USER ||--o{ ITEM : "出借"
    USER ||--o{ BOOKING : "發起"
    ITEM ||--o{ BOOKING : "被預約"
    BOOKING ||--o| REVIEW : "完成後產生"

    USER {
        string id
        string name
        string phone
    }
    ITEM {
        string id
        string name
        string category
    }
    BOOKING {
        string id
        string status
        date startDate
        date endDate
    }
    REVIEW {
        string id
        int rating
        string comment
    }
```

## 填圖規則

1. **實體名稱用使用者原話**：欄位名稱和實體名稱盡量抄使用者說的詞（例如「出借人、借用人」）；若有對應的設計模式（例如 Aggregate Root），寫在卷宗括號裡，不要直接放進對話的圖裡。
2. **只列對話中確認的欄位**：不要替使用者補「大概會需要的」欄位；對話沒說到的欄位先空著，或標「（待釐清）」。
3. **關係標清楚多寡**：`||--o{` = 一對多（必填對可選多）；用 Mermaid 的關係符號寫清楚，不要靠文字說明代替圖示。
4. **不跳到實作細節**：欄位只寫語意型別（`string`、`date`、`int`），不寫資料庫技術細節（例如 `VARCHAR(255)`、`BIGINT`）。
5. **缺資料標待釐清**：若某個關係對話中沒說清楚（例如「一個預約可以有幾個評價？」），先在關係標籤旁括號補「（待釐清）」。
6. **必帶標題與圖例**：整張圖一定要有標題，格式為「圖型名：主題」（例如「橋接圖：全家記帳 App」）；用到非自明的記號（虛線、顏色、特殊框）時，附一則最小圖例說明它代表什麼（例如虛線＝規劃中）。

## 近似註記

無——原生型別畫得準
