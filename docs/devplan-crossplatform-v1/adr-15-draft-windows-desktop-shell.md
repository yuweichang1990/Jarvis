# ADR-15（草案）：Windows 桌面殼採自寫 Electron 薄殼

狀態：草案（2026-07-11，主 agent 依產品擁有者「支援 Windows」指示起草）；實作依本案進行，正式拍板欄待產品擁有者確認後由 X-06 回寫 spec/09。

## 背景（白話）

產品擁有者 2026-07-11 指示系統要支援 Windows、Android、iOS 三種作業系統。Android 在 ADR-13 裡本來就是「同一份網頁包的第二個 Capacitor 殼」，路是現成的；**Windows 是全新的決策點**——現行文件裡桌機的出貨形態只有「瀏覽器」，而瀏覽器形態有兩個做不到的事：金鑰進不了系統級保險箱（只能用瀏覽器內的加密儲存，明確標示過「較弱」）、設計卷宗進不了使用者看得到的真資料夾（違反「持久靠檔案、資料自主」的產品底線）。要讓 Windows 成為與 iPad 對等的正式平台，必須選一個桌面殼。

## 決定

用 **Electron 寫一個自持的薄殼**（新 workspace `packages/desktop/`，主行程＋preload 橋合計約三百行），不採用任何社群包裝框架（例如 capacitor-community 的 electron 平台）。殼只做四件事：

1. 開一個視窗載入 packages/app 建置出的同一份網頁（與 iOS、Android 殼共用同一個 dist）。
2. 經 preload 以 `contextBridge` 暴露一個白名單橋 `window.jarvisDesktop`：檔案七方法（讀寫改名等，全部限制在使用者挑選資料夾下**自建的 jarvis 專屬子資料夾**——實際卷宗根——之內，並絕不覆寫非 jarvis 產出的既有檔案，O-1）、金鑰三方法（load／save／remove，底層 `safeStorage`，即 Windows 的 DPAPI 使用者帳戶綁定加密）、挑資料夾、在檔案總管顯示。
3. 安全基線：`contextIsolation: true`、`nodeIntegration: false`、sandbox 開啟；導航鎖（`will-navigate` 與 `setWindowOpenHandler` 擋一切外部網址）；權限請求（`setPermissionRequestHandler`）預設拒絕；絕不關閉 `webSecurity`。
4. 打包成 Windows 安裝檔（electron-builder 或等效工具）。

app 側只多一個插頭：`platform/desktop/` 把這座橋翻譯成既有的 port 介面（JarvisFs、KeyStorage）。共用層一行不改。

## 理由（含捨棄的替代方案）

- **為什麼 Electron**：渲染引擎就是 Chromium，與現有 Playwright e2e 基準同引擎，畫布行為可預期；Node fs 直接給真資料夾；`safeStorage` 直接給 DPAPI；全 JavaScript，符合 2026-07-03 技術棧拍板（shell＋skill＋HTML/JS＋Python）。體積大（約兩百 MB）是已知代價，對單機生產力工具可接受。
- **捨 Tauri**：需引入 Rust 工具鏈與另一套建置系統，違反技術棧拍板的「除非明顯優勢」條款；其主要優勢（安裝包小、記憶體省）不是本產品的瓶頸；且其 WebView（Windows 上是 WebView2）與 e2e 基準引擎不同，畫布手感要重驗。
- **捨「Windows 就用 PWA」**：致命傷是金鑰——瀏覽器裡沒有任何路徑能進 DPAPI 這類系統保險箱，只能停在現有「明確標示較弱」的 WebCrypto 方案。真資料夾這件事瀏覽器其實做得到一半（File System Access API 可以挑資料夾讀寫），但資料夾授權跨重啟要使用者重批、體驗不穩定，而且打包發行與端對端測試的可控性都比自家殼差。瀏覽器形態仍保留，定位是「開發與試用入口」，不是 Windows 的出貨形態。
- **捨 capacitor-community 的 Electron 平台**：多一層別人維護的包裝換不到什麼——我們的平台差異已經收斂在自家 port 介面，直接寫三百行殼比對齊社群包裝的生命週期更省、更可控（依賴極簡原則）。

## 已知風險

Electron 環境直連 api.anthropic.com 的 CORS 行為未實測：依官方 SDK 瀏覽器直連機制預期可行，實作卡內含不用真金鑰的傳輸探針；若失敗，備援是把請求經橋轉主行程代理（介面已預留，不預建）。語音在 Electron 沒有可用後端，Windows 版誠實降級為打字輸入（FR-22 桌機語音本為加分項）。
