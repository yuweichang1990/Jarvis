# jarvis 隱私政策草稿（Privacy Policy Draft）

## 白話導讀

這份文件是**還沒上線的草稿**，不是正式生效的隱私政策。它是為了 T-08「發版前置物」這張任務卡準備的：Apple 在審核 TestFlight 內測版之前，會要求開發者提供一個「隱私政策頁面」（Privacy Policy Page，一個公開網址，任何人不用登入就能打開來看），說明這個 App 到底怎麼處理使用者的資料。沒有這個網址，TestFlight 送審會被卡住。

這份草稿只做文案。實際要把文案貼到哪個網站、產生哪個網址、以及把網址填到 Apple 後台哪個欄位，是產品擁有者（你）要做的事，草稿最後有一份「擁有者上線清單」列清楚步驟。

下面正文採**中英雙語**：中文在前，是給你和中文使用者看的；英文在後，是給 Apple 審核團隊看的正式對照版本（Apple 審核通常需要看得懂英文版）。兩版內容意思一致，只是語言不同。

正文裡每一條聲明，我都對照了 `docs/devplan-app-v1/01-goals.md` 第 5 章的 FR-16（金鑰只存本機、只送官方端點）與第 6 章「隱私」小節的文字去寫，盡量不多講、不少講。有幾個地方目前的規格文件裡沒有明確寫到（例如聯絡信箱、是否要在 iCloud 備份裡排除卷宗檔案），我標成「【待擁有者確認】」，請你確認或補上，而不是我自己編一個答案。

---

## 中文版（正式文本）

# jarvis 隱私政策

**最後更新日期**：【待擁有者確認：請填入正式上線當天的日期】

jarvis 是一個裝在你 iPad 或桌機瀏覽器上的設計對話工具，用來陪你把產品想法聊清楚、畫成標準設計圖。這份文件說明我們如何處理你在使用 jarvis 時產生的資料。

### 1. 你的 Anthropic API 金鑰

jarvis 採用「自帶金鑰」（BYOK，Bring Your Own Key）的方式運作：你要自己申請並輸入自己的 Anthropic API 金鑰，App 才能呼叫 AI。

- 你的金鑰只會存在你自己的裝置本機：在 iPad 上存在系統的鑰匙圈（iOS Keychain），並設定為「僅限本機、裝置解鎖後才可讀取」，不會被系統的 iCloud 備份一併帶走；在桌機瀏覽器上存在瀏覽器的 localStorage。
- 你的金鑰只會用來直接呼叫 Anthropic 官方的 API 端點（`api.anthropic.com`），不會經過我們或任何第三方的伺服器轉手。
- 我們（jarvis 的開發者）沒有架設任何自己的後端伺服器。因此,我們沒有管道、也沒有能力收到你的金鑰。

### 2. 你的對話內容與設計卷宗

你跟 AI 聊天的內容，以及聊天過程中產生的「設計卷宗」（一組記錄你的想法與設計結論的檔案，包含 `intent.md`、`architecture.md`、每張設計圖的場景檔與匯出圖、`README.md`、`session.json`），只會寫入你這台裝置上、App 專屬的文件目錄，並透過 iOS 內建的「檔案」App 讓你自己看到、匯出、帶走。

- 這些內容離開你裝置的唯一路徑，是你自己主動做的兩件事：（一）呼叫 Anthropic API 取得 AI 的回覆；（二）你自己選擇「匯出」或「分享」，把卷宗傳到你自己的雲端硬碟或其他 App。
- 我們不會、也沒有管道把你的對話或卷宗上傳到我們自己的伺服器,因為我們根本沒有伺服器。
- 這些檔案是否會被包含在你手機自己的 iCloud 裝置備份裡，取決於你自己 iOS 裝置的備份設定，不是我們額外做的動作。【待擁有者確認：若技術上已把卷宗目錄排除在 iCloud 備份之外，請在此明確補充說明；目前規格文件僅明確排除 API 金鑰進 iCloud 備份，未明確提及卷宗檔案本身】

### 3. 語音輸入

在 iPad 上，「按住說話」功能使用 Apple 內建的語音辨識框架（SFSpeechRecognizer），支援繁體中文即時轉文字。根據 Apple 官方對這個框架的公開說明，語音辨識可能在你的裝置本機完成，也可能將你的語音音訊傳送到 Apple 自己的伺服器處理，實際採用哪一種由 Apple 的系統決定，不是我們自行選擇或架設的伺服器,我們對這段過程沒有存取權。

辨識出來的文字，會先讓你在輸入框裡確認過,你按下送出後，這段文字才會真的送去給 AI(而且送去之前一律先經過我們的內容清洗程序，過濾控制字元與已知的注入攻擊樣式)。我們不會在你確認前就把內容送出去。

### 4. 我們不做的事

- 目前 jarvis 沒有在 App 裡放入任何用於分析使用行為、追蹤使用者或投放廣告的第三方套件，也沒有廣告。【待擁有者確認：此聲明是根據目前技術選型清單（`docs/design-2026-07-10/03-architecture.md` 第 9 節）裡沒有列出任何分析或廣告用套件所做的推斷，規格文件本身沒有一條「絕不使用分析追蹤」的明文宣告；若之後技術棧有變動，請一併回來更新這頁】
- 我們不會把你的任何資料賣給第三方或分享給第三方,因為我們的架構讓我們根本收不到這些資料。

### 5. 你的權利與資料歸屬

你的設計卷宗完全屬於你：存在你自己看得到的文件目錄裡，格式一律是公開標準(Markdown、JSON、SVG，PNG 為選配)，在你刪除 App 之前，隨時可以整包帶走。

要刪除資料，直接在你的裝置上刪除對應的檔案，或整個移除 App 即可。我們這邊沒有留存任何副本可以刪,因為我們從來就沒有收到過。

### 6. 這個 App 適合的使用者

jarvis 不特別鎖定任何年齡層,但需要你自己申請並管理 Anthropic API 金鑰,屬於面向具備一定技術操作能力的使用者的工具。

### 7. 聯絡我們

如果你對這份隱私政策有任何問題，可以透過以下方式聯絡我們：

【待擁有者確認：請填入聯絡信箱或表單連結；Apple 審核與使用者提問都需要一個可實際聯絡到人的管道】

### 8. 本政策的更新

我們若調整資料處理方式，會更新這份文件並更新上方的「最後更新日期」。建議在每次發版（見發版檢查清單）時一併檢查這頁內容是否仍與實際行為一致。

---

## English Version (Official Text)

# jarvis Privacy Policy

**Last updated**: 【Owner to confirm: fill in the actual launch date】

jarvis is a design-conversation companion app for iPad and desktop browsers that helps you talk through a product idea and turn it into standard design diagrams. This document explains how we handle the data generated while you use jarvis.

### 1. Your Anthropic API Key

jarvis works on a "Bring Your Own Key" (BYOK) basis: you obtain and enter your own Anthropic API key, which the app uses to call the AI.

- Your key is stored only on your own device: on iPad, it is stored in the system Keychain, configured to be accessible only on this device and only after the device is unlocked, and is explicitly excluded from iCloud backup; on desktop browsers, it is stored in the browser's localStorage.
- Your key is used only to call Anthropic's official API endpoint (`api.anthropic.com`) directly. It never passes through our servers or any third party's servers.
- We (the developers of jarvis) do not run any backend server of our own. As a result, we have no channel and no ability to ever receive your key.

### 2. Your Conversations and Design Dossiers

Your conversations with the AI, and the "design dossier" produced from them (a set of files recording your ideas and design decisions, including `intent.md`, `architecture.md`, the scene files and exported images for each diagram, `README.md`, and `session.json`), are written only to an app-specific documents folder on your own device, and are visible to and exportable by you through Apple's built-in Files app.

- The only two paths by which this content ever leaves your device are actions you initiate yourself: (a) calling the Anthropic API to get an AI response, and (b) choosing to "export" or "share" the dossier to your own cloud storage or another app.
- We never upload, and have no channel to upload, your conversations or dossiers to any server of ours, because we do not have a server.
- Whether these files are included in your own device's iCloud backup depends on your own iOS device backup settings, not on any additional action we take. 【Owner to confirm: if the dossier directory has been technically excluded from iCloud backup, please state that explicitly here; the current spec only explicitly excludes the API key from iCloud backup, not the dossier files themselves】

### 3. Voice Input

On iPad, the "press-and-hold to talk" feature uses Apple's built-in Speech framework (SFSpeechRecognizer), which supports real-time Traditional Chinese transcription. Per Apple's own public documentation for this framework, speech recognition may be performed entirely on-device, or your audio may be sent to Apple's own servers for processing; which path is used is determined by Apple's system, not chosen or operated by us, and we have no access to that process.

Transcribed text is shown to you in the input box for confirmation first; only after you tap send does that text actually get sent to the AI (and it always passes through our content-sanitization step first, which filters control characters and known prompt-injection patterns). We never send your voice input before you have confirmed it.

### 4. What We Don't Do

- jarvis currently does not include any third-party SDK for analytics, user tracking, or advertising, and displays no ads. 【Owner to confirm: this statement is inferred from the absence of any analytics or advertising package in the current technology selection list (`docs/design-2026-07-10/03-architecture.md`, section 9); the spec does not contain an explicit "we will never add analytics" commitment. Please revisit this page if the technology stack changes.】
- We do not sell or share any of your data with third parties, because our architecture means we never receive that data in the first place.

### 5. Your Rights and Data Ownership

Your design dossier belongs entirely to you: it lives in a documents folder you can see yourself, in open standard formats (Markdown, JSON, SVG, with PNG optional), and you can take the whole thing with you at any time before you delete the app.

To delete your data, simply delete the corresponding files on your device, or remove the app entirely. We hold no copy to delete on our end, because we never received one.

### 6. Intended Users

jarvis is not targeted at any specific age group, but requires you to obtain and manage your own Anthropic API key, making it a tool intended for users with a reasonable degree of technical familiarity.

### 7. Contact Us

If you have any questions about this privacy policy, you can reach us at:

【Owner to confirm: please fill in a contact email or form link; Apple review and user inquiries both require a reachable contact channel】

### 8. Changes to This Policy

If how we handle data changes, we will update this document and the "Last updated" date above. We recommend re-checking this page for accuracy at every release (see the release checklist).

---

## 附錄：擁有者上線清單

這一段是給產品擁有者（你）的操作清單，不是隱私政策正文的一部分。

1. **放哪裡**：把上面「中文版」與「English Version」兩段文字整理成一個網頁，放到任何「公開、免登入就能打開」的靜態網頁空間即可，沒有強制要求。常見選項：
   - **GitHub Pages**：最省事，這個 repo 本身就在 GitHub 上，開一個 `gh-pages` 分支或用現有分支的 `/docs` 資料夾啟用 GitHub Pages，把這份文件轉成一個 `.html`（或直接用 GitHub 對 Markdown 的原生渲染網址）就有一個公開網址。
   - 其他靜態頁服務（Notion 公開頁、Vercel、任何你熟悉的空間）也都可以，只要求「公開可讀、網址穩定」。
2. **App Store Connect 要填哪裡**：登入 App Store Connect,進入你的 App 的「App 資訊」（App Information）頁面，找到「隱私政策網址」（Privacy Policy URL）欄位，貼上第 1 步產生的網址。日後若要申報「App 隱私」詳情（App Privacy／Nutrition Label），系統也會引用同一個網址。
3. **上線前再檢查一次**：對照 T-08 卡片的驗收條件與 `01-goals.md` 第 8 章「發版檢查清單」裡的「隱私政策頁連結有效」一項,確認網址打開沒有 404、內容跟這份草稿最終定案的版本一致。
4. **待你確認後才算定案的三處**：
   - 卷宗檔案是否要額外排除在 iCloud 備份之外（目前只有 API 金鑰明確排除）。
   - 分析追蹤／廣告 SDK 的「沒有使用」聲明,是否要留著、加強或改成更保守的措辭。
   - 對外聯絡信箱或表單連結。
