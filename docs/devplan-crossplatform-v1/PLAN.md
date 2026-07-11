# 三平台支援開發規劃（Windows／Android／iOS）— devplan-crossplatform-v1

狀態：規劃完成，待審查（2026-07-11）。審查通過後才開工。
授權來源：產品擁有者 2026-07-11 指示「讓此系統支援 Windows、Android、iOS 三種作業系統，盡可能抽出可共用的部分」。這等於把原本排在 v2 的 Android 殼（FR-30）提前，並新增一個文件裡從未出現過的目標平台：Windows 桌面。決策紀錄見 [docs/decisions/2026-07-11-three-platform-mandate.md](../decisions/2026-07-11-three-platform-mandate.md)。

---

## 1. 白話導讀

這份規劃在回答一個問題：**怎麼讓同一套 jarvis app 在 iPad、Android 平板、Windows 電腦上都能真的用**，而且改動越集中越好、共用的部分越多越好。

先講結論的形狀。整個系統像一棟三層樓：

- **頂層是共用的大腦與臉**：對談引擎、選圖、卷宗規則（packages/core），加上畫面與互動（packages/app 的 UI 與各模組）。這一層三個平台完全共用，一行都不用為平台改。
- **中間是一排「插座」（平台移植層，ports & adapters）**：檔案怎麼寫、金鑰放哪裡、語音去哪聽、分享怎麼做——這四件事每個作業系統的做法都不同，所以我們定義統一的插座規格（port，介面），上層只對插座說話。
- **底層是每個平台自己的「插頭」（adapter，配接器）**：iOS 和 Android 的插頭由 Capacitor（把網頁包成手機 app 的殼框架）提供，Windows 的插頭由一個我們自己寫的 Electron 薄殼（用 Chromium 包網頁成桌面程式）提供。

偵察發現了一件必須誠實說的事：**插座其實早就設計好了，但原生插頭從來沒做過**——現在就算跑在 iPad 上，檔案還是寫進記憶體假件（重開就消失）、金鑰沒有進鑰匙圈、原生語音外掛從未被接上。所以這份規劃的第一個受益者其實是 iOS 本身：做完之後，三個平台才「都是真的」。

工作分三波：**Wave A 打地基**（把插座正式化、立守門規則），**Wave B 三路並行**（Capacitor 真插頭＋Android、Windows 殼、介面能力適配），**Wave C 收口**（CI 自動建置矩陣、文件與規格回寫）。每波交界設檢查點，由 fable 級稽核員對照本文件驗收，確保沒走偏。

---

## 2. 現況體檢（2026-07-11 偵察結論）

這一節在講：動工前，程式碼實際長什麼樣。三個偵察員（平台耦合、建置工具鏈、文件錨點）的完整報告已彙整，以下是影響設計的關鍵事實。

### 2.1 好消息：接點都在，而且集中在一個地方

- 每個平台相依的能力都已經有介面（port）：檔案系統三個面向（寫入 `FilesystemLike`、讀取 `FileCabinetFs`、遷移 `MigrationFsLike`）、金鑰保存 `KeyStorage`（含 `KeychainPluginLike` 外掛口）、語音 `SpeechPort`（含 `CapacitorSpeechPluginLike` 外掛口）、分享 `SharePort`。
- 全部的組裝發生在**唯一一個組裝點**：`packages/app/src/app-shell/AppShell.tsx` 的 `buildWiring()`。全 repo 只有這裡呼叫過一次 `Capacitor.isNativePlatform()`。
- packages/core 完全純邏輯，零平台相依；Excalidraw 只進 scene-bridge（守門規則 b 保證）。

### 2.2 壞消息：原生那條路一直是 stub（假件）

| 缺口 | 現況 | 後果 |
|---|---|---|
| 檔案系統 | 不分平台一律 `createBrowserFs()`（記憶體 Map） | iPad 上卷宗重開 app 就消失；真正的 `@capacitor/filesystem` 實作從未存在 |
| 金鑰保存 | 原生走 `createMemoryStorage()`；`createKeychainStorage()` 寫好了但沒人呼叫 | 鑰匙圈接線是空的，也沒裝任何 secure-storage 外掛 |
| 語音 | `pickSpeechPort()` 從未收到 `capacitorPlugin` | iPad 上語音按鈕永遠隱藏（只有桌機 Chrome 的 Web Speech 會動） |
| 分享 | `SharePort` 無任何實作，UI 的 share 參數沒被傳入 | 檔案櫃的分享功能是死的 |

### 2.3 兩個工程債，這次一併還

1. **Capacitor 版本分裂**：原生殼 packages/shell 用 Capacitor 7（ios/ 專案也是 7 生成的，ADR-13 拍板時寫的就是 7），但 packages/app 的外掛型別依賴裝到了 8（`@capacitor/core ^8.4.1` 等）。兩個大版的原生執行期互不相容，加 Android 之前必須統一。本規劃統一到 **7**（理由見 §4.7）。
2. **CI 只跑 Python**：現行 GitHub Actions 完全沒跑 TypeScript 測試、守門規則、e2e。整套 TS 品質閘門目前只存在於本機。Wave C 補齊，並順勢加上 Android 與 Windows 的建置工作。

---

## 3. 目標與非目標

**目標（做完的樣子）：**

1. 同一份程式碼建置出三個平台的可用 app：iOS（Capacitor 殼）、Android（Capacitor 殼）、Windows（Electron 薄殼）。瀏覽器形態照舊保留（開發與試用入口）。
2. 平台差異全部收進 `packages/app/src/platform/` 一層；上層程式碼與 packages/core 一行平台判斷都沒有。
3. 三個平台的金鑰都放進該平台的系統級保險箱（iOS Keychain、Android Keystore、Windows DPAPI）。
4. 守門規則（架構紀律測試）擴充，讓「平台耦合只准在移植層」變成機器強制，不靠自覺。
5. CI 對每個平台至少做到建置驗證（Android 出 debug apk、Windows 出可執行包），TS 測試全量進 CI。

**非目標（明確不做，避免範圍爬行）：**

- 不動對談方法論、選圖、卷宗格式——core 零修改（型別搬家除外）。
- 不做 Windows 語音：Electron 裡的 Web Speech 沒有語音後端，裝假不如誠實降級成打字輸入（FR-22 本來就把桌機語音列為加分項）。
- 不升級瀏覽器形態的檔案持久化（OPFS）：瀏覽器仍是開發與試用入口，記憶體檔案系統照舊；列入 backlog。
- 不架任何伺服器（ADR-13 不變，三平台都是 BYOK 直連 api.anthropic.com）。
- macOS／Linux 桌面：Electron 殼天生可跨，但本波不驗收、不出包。

---

## 4. 架構設計

### 4.1 平台移植層：一排插座，四種插頭

白話：上層程式碼只對「插座規格」說話；每個平台交出一組符合規格的「插頭」。開機時偵測自己在哪個平台，把對的插頭插上。

```mermaid
flowchart LR
  subgraph shared["共用層（三平台一行不改）"]
    core["packages/core 引擎與卷宗規則"]
    ui["packages/app UI 與各模組"]
  end
  subgraph ports["平台移植層 packages/app/src/platform/"]
    P["ports：FsPort ｜ SecureStore ｜ Speech ｜ Share ｜ Caps"]
  end
  subgraph adapters["各平台插頭"]
    W["web/（瀏覽器：記憶體 fs、WebCrypto）"]
    C["capacitor/（iOS＋Android：真 Filesystem、Keychain/Keystore、原生語音）"]
    D["desktop/（Windows：Electron 橋、Node fs、DPAPI）"]
  end
  core --> ui --> P
  P --> W
  P --> C
  P --> D
```

新目錄（Wave A 建立）：

```
packages/app/src/platform/
  types.ts      # 平台中立的 port 型別與常數（不 import 任何 @capacitor/*）
  detect.ts     # detectPlatform(): "web" | "ios" | "android" | "windows"
  index.ts      # resolvePlatformServices(): PlatformServices（唯一出口）
  web/          # 現有 browserFs、WebCrypto 金鑰、Web Speech 的掛載
  capacitor/    # Wave B 補：真 Filesystem、secure-storage、speech 外掛、share
  desktop/      # Wave B 補：對 window.jarvisDesktop 橋的配接器
```

`PlatformServices` 是組裝點唯一要拿的東西：

```ts
interface PlatformServices {
  platform: "web" | "ios" | "android" | "windows";
  fs: JarvisFs;                    // 三面合一，見 §4.3
  keyStorage: KeyStorage;          // 金鑰保存，見 §4.4
  speechPlugin: CapacitorSpeechPluginLike | null;  // 原生語音外掛（有才給）
  speechWindow: Window | null;     // Web Speech 的來源（web 才給）
  share: SharePort | null;         // 分享（capacitor 才有）
  revealInFolder: ((path: string) => Promise<void>) | null;  // Windows 才有
  caps: PlatformCaps;              // 能力表：UI 據此決定顯示什麼話術
}
```

平台偵測（`detect.ts`）**零 import、全走 window 全域**：先看 `window.jarvisDesktop`（Electron preload 注入的橋）→ 回 `windows`；再看原生殼執行期注入的 `window.Capacitor` 全域（讀它的 `getPlatform()`，**不** import `@capacitor/core`）→ 回 `ios`／`android`；都不是回 `web`。因此 `detect.ts` 要列入守門規則 (e)(f) 的允許清單（§4.8）。

接線凍結規則（審查 H1 修補）：`platform/index.ts` 的三分支接線在 **Wave A 一次寫死**——X-01 先建好 `platform/capacitor/index.ts` 與 `platform/desktop/index.ts` 兩個空殼（被呼叫時明確拋錯「此插頭尚未接線」，fail-closed，不裝正常）；Wave B 的兩張卡只填自己子目錄內的實作，**一律不碰** `platform/index.ts` 與 `detect.ts`。這樣三卡的檔案所有權才真正互斥。

### 4.2 誰能 import 誰（邊界規則，之後由守門規則強制）

- 功能模組（ui、dossier-writer、migration、key-vault、voice…）只准 import `platform/types.ts` 的型別，**不准** import `platform/web|capacitor|desktop` 的實作。
- 只有組裝點（app-shell）准呼叫 `resolvePlatformServices()`。
- `@capacitor/*` 與 `@capacitor-community/*` 只准出現在 `platform/capacitor/**` 與 packages/shell。
- `jarvisDesktop` 這個全域名只准出現在 `platform/desktop/**`（app 側）與 packages/desktop 的 preload（殼側）。
- packages/app 之內禁止 import Node 內建模組（fs、path、electron）——那些只准活在 packages/desktop。

### 4.3 檔案系統 port 的統一：三面合一、去 Capacitor 型別

白話：現在的三個檔案介面其實講的是同一種話（Capacitor 的選項物件格式），只是各自宣告了一份，而且型別直接從 `@capacitor/filesystem` 進口。Wave A 做兩件事：

1. **自己宣告這套型別**（放 `platform/types.ts`），格式與 Capacitor 對齊但不 import 它——`Directory`、`Encoding` 這兩個被當「值」用的列舉，改成我們自己的字串常數（`JARVIS_DIRECTORY_DOCUMENTS`、`JARVIS_ENCODING_UTF8`），由 capacitor 插頭負責翻譯回真列舉。這招 voice 模組已經用過（`CapacitorSpeechPluginLike` 就是手抄鏡像），是既有慣例。
2. **三面合一**：`type JarvisFs = FilesystemLike & FileCabinetFs & MigrationFsLike`（writeFile、rename、mkdir、deleteFile、readdir、readFile、stat）。現有的 `createBrowserFs` 本來就同時實作前兩面，補齊即可。消費端（writer、migration、FileCabinet）簽名不變，只是型別來源搬家——**行為零變化**。

各平台的檔案落點：

| 平台 | 實作 | 卷宗根位置 | 改名（rename）語意 |
|---|---|---|---|
| web | 記憶體 Map（現況） | 不落盤（試用性質） | 模擬嚴格模式可測 |
| iOS | `@capacitor/filesystem` | app 文件沙盒（檔案 App 可見，FR-23） | 可能不覆蓋既有檔 |
| Android | 同上 | app 文件目錄（檔案 App／USB 可見） | 同上，且跨檔案系統可能失敗 |
| Windows | Node fs（經橋） | 使用者挑選的資料夾下**自建的 `jarvis` 專屬子資料夾**（預設「文件」→ 實際根為「文件\jarvis」） | Windows rename 不覆蓋既有檔 |

改名語意是老朋友：卷宗寫入器早已採「防禦性先刪後改名」（T-25 審查教訓），這套防禦對四個平台一體適用，合約測試會逐一驗證。

**O-1 在 Windows 的守法（審查 H2 修補）**：使用者挑資料夾時可能挑到裝滿既有檔案的地方（例如整個「文件」），而「先刪後改名」的防禦寫法若直接以挑選的資料夾當根，就可能刪到、蓋到使用者的既有檔案——正面違反 O-1（禁止寫入使用者既有檔案）。所以桌面橋**一律**在挑選的資料夾底下自建 jarvis 專屬子資料夾當實際卷宗根（與 iOS 沙盒語意對齊），橋的每個寫入方法都做兩層檢查：路徑正規化後必須落在專屬根之內（防 `../` 逃逸），且「絕不覆寫任何非 jarvis 產出的既有檔案」要有測試證明。這兩條都進 X-03 驗收與 CP-2 安全稽核清單。

### 4.4 金鑰保存：每個平台都進系統級保險箱

| 平台 | 機制 | 白話 |
|---|---|---|
| iOS | Keychain（經 Capacitor secure-storage 外掛，`whenUnlockedThisDeviceOnly`） | 系統鑰匙圈，不進 iCloud |
| Android | Keystore（同一個外掛的 Android 面，底層 EncryptedSharedPreferences） | 系統金鑰庫加密後存本機 |
| Windows | Electron `safeStorage`（底層 DPAPI，綁定 Windows 使用者帳戶加密）＋密文落 app 資料目錄 | 換人登入或搬硬碟都解不開 |
| web | 現況不變：WebCrypto AES-GCM 包裝進 localStorage，Settings 誠實標示「較弱」 | 試用入口，維持現有警語 |

介面不用新發明：iOS 與 Android 走既有的 `KeychainPluginLike` 口（挑一個同時支援兩平台的 Capacitor 7 外掛，候選 `capacitor-secure-storage-plugin` 或 `@aparajita/capacitor-secure-storage`，實作卡拍板；換外掛只動 capacitor 插頭一檔）。Windows 走既有的 `KeyStorage` 三方法（load／save／remove），由桌面橋實作。

守門規則 (c) 的配套裁決（2026-07-11，X-02 施工時發現衝突）：secure-storage 外掛的 **import 位置**放寬到 platform/capacitor/（插頭只建構外掛物件、轉手給 key-vault 的 createKeychainStorage）；金鑰**明文**的兩道管制（readKeyMaterial 呼叫位置、sk-ant- 字面值）對 platform/capacitor 照常生效，有紅案例測試釘住。

### 4.5 語音：兩真一誠實降級

| 平台 | 來源 | 說明 |
|---|---|---|
| iOS | `@capacitor-community/speech-recognition`（底層 SFSpeechRecognizer） | 外掛早已列在 shell 依賴，只差把外掛注入 `pickSpeechPort()`——這次接上 |
| Android | 同一個外掛（底層 android.speech.SpeechRecognizer） | 不用另寫 Kotlin；zh-TW 辨識需要裝置有 Google 語音服務，列入擁有者驗收 |
| Windows | 無 | Electron 的 Web Speech 沒有後端。語音按鈕不出現，Settings 說明「此平台用打字輸入」——誠實降級，不裝假（禁止事項「不得宣告模式切換／裝正常」的同族紀律） |
| web | Web Speech（Chrome 系） | 現況不變 |

`pickSpeechPort()` 的優先序（原生外掛優先，退 Web Speech，再退 null 隱藏按鈕）已經寫好且有測試，Wave B 只是第一次把真外掛餵進去。

### 4.6 Windows 殼選型：自寫 Electron 薄殼（ADR-15 草案）

這是本規劃唯一的全新架構決策，完整草案見 [adr-15-draft-windows-desktop-shell.md](./adr-15-draft-windows-desktop-shell.md)。一句話版：

- **選 Electron、而且是自己寫的薄殼**（主行程＋preload 橋約三百行，不用任何社群包裝框架）：同一份 Chromium 渲染（跟 e2e 基準同引擎）、Node fs 給真資料夾、safeStorage 給 DPAPI、全 JavaScript 符合技術棧拍板。
- **不選 Tauri**：要引入 Rust 工具鏈，違反技術棧決策（shell＋skill＋HTML/JS＋Python，除非明顯優勢）；它的優勢（體積小）對本產品不關鍵。
- **不選 PWA 現況**：金鑰保存弱（做不到系統保險箱）、卷宗進不了真資料夾（違反「持久靠檔案、使用者資料自主」的產品底線）、離線安裝體驗差。
- 安全基線寫死進驗收：`contextIsolation: true`、`nodeIntegration: false`、sandbox 開啟、preload 只暴露白名單方法、導航鎖（`will-navigate` 與 `setWindowOpenHandler` 擋一切外部網址）、權限請求（`setPermissionRequestHandler`）預設拒絕、**絕不**用關閉 `webSecurity` 之類的作弊解法。

新 workspace：`packages/desktop/`（main.ts、preload.ts、打包設定）。渲染端載入 packages/app 建置出的同一份 dist——hash 路由相容 file://，但**資產路徑需 X-01 先把 Vite base 改成 `./`**（現況是絕對路徑，file:// 直接白屏，審查 H3）；若相對 base 出現副作用，備援是殼內以自訂協定服務 dist。

已知風險與備援：Electron 環境直連 api.anthropic.com 的 CORS 行為未實測。依 SDK 的 `dangerouslyAllowBrowser` 機制預期可行；X-03 內含一個不用真金鑰的傳輸探針（拿非 sk-ant 格式的假字串呼叫，能收到 API 的 401 錯誤本身就證明傳輸通了）。萬一探針失敗，備援是把 fetch 經橋轉主行程代理——只在需要時才做，不預先建。

### 4.7 Capacitor 統一到 7

分裂現況：shell（core／cli／ios／speech-recognition 全 ^7）對 app（core／filesystem／share 全 ^8）。統一到 7 的理由：ADR-13 拍板文寫的是 Capacitor 7；ios/ 原生專案是 7 生成的，升 8 要重生專案而本機沒有 Mac 可驗證；speech-recognition 外掛的既有版本是 ^7。做法：Wave A 先把 app 對 `@capacitor/*` 的型別依賴全數移除（§4.3 的手抄鏡像），Wave B 的 capacitor 插頭再以 ^7 裝回真依賴。若屆時發現 filesystem／share 沒有可用的 7 相容版（依 Capacitor 官方外掛的版本慣例，7.x 存在），備援才是全面升 8 並重生 ios/——屆時另記決策。

### 4.8 守門規則擴充（tools/arch-guardrails）

照現有機制加（rules.ts 純函式＋fixtures＋真樹零違規斷言）：

| 新規則 | 內容 |
|---|---|
| (e) capacitor-only-in-platform | `@capacitor/*`、`@capacitor-community/*` 只准 `packages/app/src/platform/capacitor/**` 與 `packages/shell/**` import（`platform/detect.ts` 禁 import、只准讀 `window.Capacitor` 全域） |
| (f) desktop-bridge-only-in-platform | `jarvisDesktop` 識別字只准出現在 `packages/app/src/platform/desktop/**`、`packages/app/src/platform/detect.ts` 與 `packages/desktop/src/preload*` |
| (g) no-node-builtins-in-app | `packages/app/src/**` 禁 import 任何 Node 內建模組（採 `node:module` 的 `builtinModules` 全清單，含 `node:` 前綴與子路徑）與 `electron`——手挑清單會沉默漏防（審查追補） |
| (h) platform-impls-only-from-composition | `platform/web|capacitor|desktop/**` 只准被 `platform/index.ts`、`platform/detect.ts` 與測試 import；功能模組只准碰 `platform/types` |

既有規則 a–d 與 no-bypass sanitize 清單照舊全綠。**真樹掃描根要跟著擴**（審查 M7 修補）：rules.test.ts 的真樹零違規斷言是按子目錄呼叫 scanRepo 的，新規則管到 packages/shell 與 packages/desktop，掃描根沒加就是裝樣子的規則——X-01 在 Wave A 就把 packages/shell 與 packages/desktop **兩個**掃描根都寫進去（scanRepo 對不存在的目錄容錯回空清單，desktop 落地前是空集合、落地後自動被涵蓋，零時序問題）。

### 4.9 能力對照總表（caps，UI 話術的單一依據）

| 能力 | web | iOS | Android | Windows |
|---|---|---|---|---|
| 卷宗落真檔案 | 否（記憶體） | 是（文件沙盒） | 是（文件目錄） | 是（真資料夾） |
| 金鑰系統保險箱 | 否（WebCrypto 警語） | 是（Keychain） | 是（Keystore） | 是（DPAPI） |
| 語音輸入 | Chrome 系可 | 是（原生） | 是（原生） | 否（打字） |
| 分享／匯出 | 否（backlog） | 是（Share sheet） | 是（Share sheet） | 是（開啟資料夾） |
| 筆輸入 pen-only | 視硬體 | 是（Pencil） | 是（S-Pen 類） | 滑鼠鍵盤為主 |

---

## 5. 任務卡

執行者依產品擁有者指示為 **fable 級 subagent**（2026-07-11 追加指示：額度足夠，實作也用 fable）；每張卡照固定收尾（實作 → code-reviewer 審查 → 修 CRITICAL 與 HIGH → 主 agent 親測）。npm 安裝一律由主 agent 統一執行（序列化，避免撞鎖）。

### Wave A（單卡，地基）

**X-01 平台移植層抽取＋守門規則擴充**
- 內容：§4.1–4.3 的 platform/ 目錄與型別、三面合一 JarvisFs、去 @capacitor 型別依賴、`resolvePlatformServices()` 與 web 插頭（現 browserFs 與 WebCrypto 掛入）、capacitor 與 desktop 兩個 **fail-closed 空殼**（§4.1 接線凍結規則）、AppShell.buildWiring 改吃 PlatformServices、§4.8 四條守門規則（含真樹掃描根擴到 packages/shell）、fs port 合約測試套件（同一套測試可對任意插頭跑，先掛 browserFs 一般與嚴格兩模式）、**Vite base 改 `./`**（審查 H3 修補：現建 dist 用絕對資產路徑，file:// 載入會白屏；相對 base 是 Capacitor 官方支援的形態，須驗證瀏覽器與 e2e 不受影響）。
- 去 @capacitor 型別依賴的完整檔案清單（審查 M2 修補，全部「僅型別與常數來源替換、不動行為」）：dossier-writer/types.ts、dossier-writer/writer.ts（Directory/Encoding 值）、migration/types.ts、migration/atomicWrite.ts、migration/migrateDossier.ts、ui/FileCabinetTypes.ts、ui/FileCabinetStore.ts、ui/useDossierListing.ts。手抄鏡像常數釘死採 Capacitor 線上字串原值（`Documents='DOCUMENTS'`、`utf8='utf8'`），讓翻譯層歸零、既有測試斷言不紅。
- 改動範圍（所有權）：packages/app/src/platform/**（新）、app-shell/AppShell.tsx、上列八檔、vite.config.ts、tools/arch-guardrails/**、packages/app 測試。**不碰** packages/shell、packages/core 邏輯、ui 元件行為。
- 驗收：全套既有測試綠（core 378、app 374、arch 43＋新規則、e2e 19）；行為零變化（e2e 原樣過，可證 base `./` 無害）；新守門規則對真樹零違規且真樹斷言涵蓋 packages/shell；`@capacitor/*` 自 packages/app/package.json 消失；fs 合約套件對 browserFs 兩模式全綠；兩個空殼插頭被呼叫時明確拋錯（有測試）。

### Wave B（三卡並行，檔案所有權互斥）

**X-02 Capacitor 真插頭＋Android 平台（iOS 一併接真）**
- 內容：platform/capacitor/（真 Filesystem fs、secure-storage 金鑰插頭選型與接線、speech 外掛注入、share 實作）；app 依賴以 ^7 裝回；packages/shell 加 `@capacitor/android` 並 `cap add android`；capacitor.config 補 android 段與 Keychain 設定；AndroidManifest 權限（RECORD_AUDIO 等）；iOS 側同步補 Podfile 外掛接線說明（cap sync 產出）；fs 合約測試以 capacitor 假件（含嚴格 rename 語意）跑綠。
- 改動範圍：packages/app/src/platform/capacitor/**、packages/shell/**、兩個 package.json（依賴段，安裝由主 agent 執行）。**不碰** ui/、app-shell/、platform/index.ts 與 detect.ts（X-01 已凍結接線，本卡只填 capacitor/ 子目錄內容）。
- 驗收：型別檢查與單元測試綠；合約測試綠；`npx cap sync android` 在本機跑通（產出 android/ 專案）；原生編譯（gradle）留給 CI（X-05）與擁有者真機段，卡面誠實標注「本機無 Android SDK，編譯證據在 CI」。

**X-03 Windows 桌面殼**
- 內容：packages/desktop/（main.ts、preload.ts、electron-builder 或等效打包設定）；橋暴露白名單方法（fs 七法、secureStore 三法、pickFolder、revealInFolder）；**O-1 防線**（§4.3：一律自建 jarvis 專屬子資料夾當卷宗根，寫入雙層檢查——路徑正規化落在根內＋絕不覆寫非 jarvis 產出的既有檔案；判別規則採最簡單的健全版：子資料夾內凡「開卷當下已存在、且不在卷宗結構登記內」的檔案一律拒刪、拒改名覆蓋）；platform/desktop/ 配接器；§4.6 安全基線（含導航鎖與權限請求預設拒絕）；keyless 傳輸探針；Playwright `_electron` 煙霧測試（開窗、e2e seam 腳本走一輪對談、卷宗真的落到暫存資料夾、金鑰經 safeStorage 存取）。
- **e2e seam 在 Electron 的啟用機制**（審查 M5 修補）：seam 要求「`?e2e=1` query＋載入前就存在的 `window.__jarvisE2E`」兩條件同時成立，Playwright `_electron` 掛 init script 趕不上主行程開窗即載入——所以主行程讀環境變數（僅測試模式）→ 載入時帶上 query、由 preload 注入 seam 物件。生產模式此路徑完全不存在。
- 改動範圍：packages/desktop/**（新）、packages/app/src/platform/desktop/**、根 package.json workspaces 增列。**不碰** ui/、packages/shell、platform/index.ts 與 detect.ts。
- 驗收：本機（Windows）`_electron` 煙霧全綠並附輸出；safeStorage 存取真的過（本機就是 Windows，可全真驗證）；O-1 兩層檢查各有紅綠測試（含「既有同名檔不被覆寫」的正面案例）；安全基線逐項檢核表通過（contextIsolation、nodeIntegration 關、sandbox、白名單橋、導航鎖、權限預設拒絕、未關 webSecurity）。

**X-04 UI 能力適配**
- 內容：caps 驅動的話術——Settings 金鑰保存位置的平台別說明（取代現在的 `insecureKeyStorage` 單旗標）、語音按鈕缺席時的誠實提示、FileCabinet 接上 share（capacitor）與 revealInFolder（desktop）、AppShell 把新 services 傳進各元件（本波 AppShell 所有權移轉給本卡）。
- 改動範圍：packages/app/src/ui/**、app-shell/AppShell.tsx（僅傳遞段）。**不碰** platform/ 實作。
- 驗收：UI 單元測試綠（含新話術案例，四平台 caps 各一組）；e2e **行為斷言不動**而綠（文案斷言允許同步更新，審查 L3 修補）；禁止事項複查（不變式 11：不得宣告模式切換——降級話術要說「用打字輸入」而不是「已切換到某某模式」）。

### Wave C（兩卡並行，收口）

**X-05 CI 平台矩陣**
- 內容：.github/workflows/ci.yml 增 job——js-tests（ubuntu：npm ci、build、全 vitest 含 arch、validate:schemas）、app-e2e（ubuntu：chromium）、android-build（ubuntu：setup-java 21，`gradlew assembleDebug`，上傳 apk 為 artifact）、windows-desktop（windows-latest：build app＋desktop 打包 `--dir`＋desktop 單元測試）；python job 照舊；維持既有 concurrency 與最小權限。
- 驗收：workflow 語法過（actionlint 或 push 前 dry 檢查）；各 job 指令在對應環境可執行（本機能驗的先驗：js、windows-desktop 兩組在本機 Windows 實跑通過）。

**X-06 文件與 spec 回寫**
- 內容：ADR-15 正式寫入 spec/09（含拍板狀態欄）；spec/07 §7.5 部署觀改三平台；spec/08 §8.9 卷宗落點增列 Android 與 Windows；devplan-app-v1 的 02（目錄樹＋desktop 容器）、03（platform ports 介面節）、04（各平台卷宗根對照表、§7 清掉「ADR-12 仍是草稿」陳舊句）；01-goals FR 表註記（FR-30 提前至本波、新增 FR-44 Windows 桌面殼）；owner-checklist 增 Android 真機段與 Windows 安裝驗證段；docs/decisions README 索引補三平台決策與 ADR-15。
- 驗收：所有錨點逐一改到（以 §9 清單為準）；mmdlint 過（若動圖）；引用一致性抽查（canonical 路徑與元件名無別名）。

依賴關係：X-01 → {X-02、X-03、X-04} → {X-05、X-06}。X-05 的 android job 依賴 X-02 產出 android/，windows job 依賴 X-03。

---

## 6. 檢查點與監督設計

產品擁有者指示：實作途中設檢查點，由 fable 級稽核員驗證是否走偏。設三個：

| 檢查點 | 時機 | 稽核內容 |
|---|---|---|
| CP-1 | Wave A 完成後 | 乾淨 context 的 fable 稽核員對照本文件 §4.1–4.3、§4.8 與 X-01 驗收欄逐項驗證：親跑全套測試、抽查「行為零變化」（e2e 未改而綠）、檢查守門規則不是裝樣子（fixtures 有紅案例）。結論 PASS 才放行 Wave B。 |
| CP-2 | Wave B 三卡齊後 | fable 稽核員驗 §4.4–4.6 落地一致；**另派 security-reviewer** 掃金鑰路徑（四平台）、preload 橋白名單、Electron 安全基線（含導航鎖與權限預設拒絕）、路徑逃逸（橋的 fs 方法必須擋 `../` 逃出卷宗根——沿用 safeManifestKey 的教訓）、O-1 正面案例（非 jarvis 產出的既有檔案零覆寫）。CRITICAL 與 HIGH 必修畢才進 Wave C。 |
| CP-3 | Wave C 完成後 | 主 agent 親跑全套（含新 CI 邏輯的本機可驗段）；fable 終審＋撰寫第三份階段快照（進度、各平台可用功能、更新後的 C4 圖與循序圖，照 status/ 慣例）。 |

稽核員拿到的材料：本文件、該波卡面驗收欄、diff 範圍。稽核員必須實跑驗證，不得只讀 diff 表態（先驗證再宣稱的全域紀律）。

---

## 7. 風險與備援

| # | 風險 | 緩解與備援 |
|---|---|---|
| 1 | Electron 直連 API 的 CORS 未實測 | X-03 keyless 探針先驗；失敗才做主行程代理（設計已留橋位，不預建） |
| 2 | secure-storage 外掛選型踩雷（7 相容、雙平台） | 介面已收斂在 `KeychainPluginLike`，換外掛只動一檔；兩個候選都不行就自寫 Capacitor 外掛（Swift＋Kotlin 各約百行，最後手段） |
| 3 | 本機無 Android SDK 與 Mac | 編譯證據移到 CI（ubuntu 自帶 Android SDK）；真機手感與語音留擁有者段（owner-checklist 增補） |
| 4 | Capacitor 7 統一時外掛沒有 7 版 | 備援：全面升 8 並重生 ios/，另記決策——不在沉默中混版 |
| 5 | 165 路徑未 commit 的既有變更疊加新工程 | 建議開工前先 /ship 既有變更（分批建議已備）；此為建議不是前置條件，規劃不因此阻塞 |
| 6 | 三卡並行互撞 | 檔案所有權矩陣寫死在卡面（§5）；AppShell 所有權按波移轉（A：X-01 → B：X-04）；npm 安裝全部經主 agent 序列化 |
| 7 | Windows 語音期待落差 | 誠實降級寫進 caps 與 Settings 話術；owner-checklist 標注這是刻意取捨（FR-22 加分項） |
| 8 | dist 資產是絕對路徑，file:// 載入白屏 | X-01 把 Vite base 改 `./` 並以瀏覽器 e2e 驗證無害；副作用再退殼內自訂協定（審查 H3） |
| 9 | Android WebView 對 SSE 串流的行為未實測 | 與 iOS 的 T-07 同族風險；owner-checklist Android 段增「真機串流煙霧」一條（X-06） |

---

## 8. 驗收判準總表（CP-3 逐項打勾）

1. 全套測試綠：core、app（含新 platform 測試）、arch（a–h＋sanitize 清單）、app e2e、desktop `_electron` 煙霧、pytest。
2. fs port 合約套件對三種插頭綠：browserFs（兩模式）、capacitor 假件（嚴格 rename）、desktop 橋假件；desktop 真橋在煙霧測試中以真檔案系統過。
3. 本機 Windows 全真驗證：打包出的 Electron app 開得起來、e2e seam 走完一輪對談、卷宗落真資料夾、金鑰過 DPAPI。
4. `npx cap sync android` 產出 android/ 專案且進版控；CI android job 出 debug apk。
5. 守門規則：真樹零違規，且每條新規則的 fixtures 含至少一個會紅的反例。
6. 文件回寫：§9 清單全數完成；ADR-15 進 spec/09。
7. 禁止事項與不變式複查：無宣告式模式切換話術、清洗通道覆蓋語音與檔名路徑（不變式 9）、O-1 卷宗外零寫入（橋的路徑防逃逸測試＋非 jarvis 既有檔案零覆寫的正面測試）。
8. 待擁有者項收攏進 owner-checklist（Android 真機章、Windows 安裝章、iOS 原有章不變）。

## 9. 文件與 spec 回寫清單（X-06 的工作底稿）

- spec/09-architecture-decisions.md：新增 ADR-15（含替代方案；拍板狀態欄**以回寫當下的實際狀態如實填寫**——草案或已拍板，不預寫，審查 L2 修補）。
- spec/07-deployment-view.md §7.5：桌機段改寫（PWA → Electron 殼＋瀏覽器試用雙軌）、增 Android 段。
- spec/08-crosscutting-concepts.md §8.9：卷宗落點三平台對照。
- docs/devplan-app-v1/01-goals.md：§5 FR-30 註記提前；新增 FR-44；§6 金鑰與語音的平台敘述更新。
- docs/devplan-app-v1/02-components.md：§6 目錄樹＋packages/desktop；§3 相關元件卡的平台段。
- docs/devplan-app-v1/03-interfaces.md：新增 platform ports 介面節（或併入 §4）。
- docs/devplan-app-v1/04-data.md：§2 卷宗根三平台對照；§7 清陳舊句、補 web 持久化 backlog。
- docs/devplan-app-v1/owner-checklist.md：增 §C-Android（含真機 SSE 串流煙霧、zh-TW 語音需裝置具 Google 語音服務）、§C-Windows（安裝包試裝與一輪真對談）。
- docs/decisions/README.md：索引補 2026-07-11 兩筆（三平台指示、ADR-15 拍板紀錄——後者於擁有者確認後補）。
