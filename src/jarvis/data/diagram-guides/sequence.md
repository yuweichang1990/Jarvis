# 時序圖（sequence）

## 何時畫

當 `arch_design` 階段使用者想談「某個操作的步驟順序」（`intentCategory = interaction`）——也就是「A 叫 B、B 又叫 C，然後怎樣回來」——就可以畫這張圖。時序圖最適合用來討論「一件具體的事情怎麼在各個模組之間流轉」，讓隱藏的交互複雜度浮出水面。

## 骨架範本

以下用「鄰里工具共享」貫穿範例：借用人借一支電鑽的完整時序——從搜尋工具、送出申請，到出借人收到通知。

```mermaid
sequenceDiagram
    participant U as 借用人
    participant App as 行動 App
    participant Match as 媒合服務
    participant Booking as 預約服務
    participant Notify as 通知服務

    U->>App: 搜尋附近電鑽
    App->>Match: 查詢可借工具
    Match-->>App: 回傳出借人清單
    U->>App: 選定出借人、送出申請
    App->>Booking: 建立預約
    Booking->>Notify: 通知出借人
    Notify-->>U: 推播確認通知
```

## 填圖規則

1. **參與者用使用者原話**：角色與模組的名稱直接抄使用者說的詞；如果使用了特定的設計模式（例如 Observer、Saga），寫在卷宗括號裡，不要直接出現在對話的圖名裡。
2. **只畫一條主線路**：時序圖聚焦在「最常見的正常流程」；錯誤處理、例外路徑另開對話討論，不要一次全塞進去。
3. **實線代表呼叫、虛線代表回應**：`A->>B` 是請求，`B-->>A` 是回應；保持一致、方向清楚。
4. **缺資料標待釐清**：對話中沒說清楚的步驟，在消息旁邊加「（待釐清）」；不要自己補填系統內部的假設步驟。
5. **不跳到實作細節**：消息文字寫「通知出借人」而非「發送 FCM push notification」——技術細節等更深入討論後再補。

## 近似註記

無——原生型別畫得準
