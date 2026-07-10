# 依賴圖（dependency）

## 何時畫

當 `arch_design` 階段使用者想談「哪個模組用到哪個模組」（`intentCategory = dependency`）——也就是「依賴鏈長什麼樣、有沒有循環依賴、誰是核心被依賴的」——就可以畫這張圖。依賴圖在 brown-field 場景尤其有用：從現有程式碼抽出依賴邊後，立刻可以看出哪裡耦合過重、哪裡可以拆開。

## 骨架範本

以下用「鄰里工具共享」貫穿範例：行動 App 依賴媒合服務與預約服務，兩個後端服務共同依賴共用函式庫（日誌、驗證、配置）。

```mermaid
flowchart LR
    App["行動 App"]
    MatchSvc["媒合服務"]
    BookingSvc["預約服務"]
    NotifySvc["通知服務"]
    SharedLib["共用函式庫\n（日誌、驗證、配置）"]

    App --> MatchSvc
    App --> BookingSvc
    BookingSvc --> NotifySvc
    MatchSvc --> SharedLib
    BookingSvc --> SharedLib
    NotifySvc --> SharedLib
```

## 填圖規則

1. **節點用使用者原話**：模組名稱盡量抄使用者說的詞；若有對應的設計模式（例如 Hexagonal Architecture、Clean Architecture 的層級），寫在卷宗括號裡，不要直接放進對話的圖名裡。
2. **箭頭代表「A 依賴 B」**：`A --> B` 讀作「A 用到 B」；方向很重要，不要混淆。
3. **找出循環依賴**：畫圖時特別留意有沒有 A → B → A 的環；有的話在卷宗備註標「（循環依賴，待討論）」。
4. **不跳到實作細節**：節點只寫模組名稱，不寫 import 路徑或套件版本號；技術細節等更深入討論後再補。
5. **缺資料標待釐清**：某個依賴關係對話中沒有明確說明，在箭頭旁括號補「（待釐清）」，不要自己推導。

## 近似註記

無——原生型別畫得準
