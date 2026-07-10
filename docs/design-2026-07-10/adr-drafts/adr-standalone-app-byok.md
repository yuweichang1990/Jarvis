# ADR-13（草稿——待拍板）：獨立平板 app＋BYOK 直連 Anthropic API＋Capacitor 殼；v2 才加薄代理

## 白話導讀

這條決定在講：jarvis 從「住在 Claude Code 裡的一個技能」長出第二個形態——一個裝在 iPad 上的獨立 app。第一版不架任何伺服器：使用者填自己的 Anthropic API 金鑰（自帶金鑰，BYOK），app 直接連官方 API；原生外衣用 Capacitor（一層薄殼，讓同一份網頁程式上 iPad，並借到系統的語音辨識和鑰匙圈）。原本的技能形態不廢，兩邊共用同一套規則資料。

狀態：設計定稿待檢視（2026-07-10，PM／設計師／架構師三角色協作＋四路審查後定稿）。

- **決策狀態**：草稿——待拍板。依據 [../../replan_2026-07-09.md](../../replan_2026-07-09.md) D4、D5。

## 背景

jarvis 原生於 Claude Code 技能形態，被宿主環境綁著手腳：一次只能一問一答（沒有獨立的即時互動層）、沒有畫布、沒有語音。設計對話的自然載體其實是平板——手繪、手勢、語音都在那裡。而設計規劃要用最好的模型，最好的模型走 API 計費，不必綁訂閱。查證確認兩件事：瀏覽器可以直連 api.anthropic.com（官方 CORS 支援，`anthropic-dangerous-direct-browser-access: true` 標頭，明文為自帶金鑰的應用設計）；純 PWA（免安裝的網頁 app）在 iPadOS 有實質缺陷——麥克風權限重複彈窗、進不了鑰匙圈。

## 決定

1. **一份 web codebase，兩種出貨**：桌機走瀏覽器（PWA），免費保留現有受眾；iPad 用 Capacitor 原生殼（取得原生語音辨識、鑰匙圈存金鑰、檔案系統），v1 走 TestFlight；Android 是同一 bundle 的第二殼。
2. **v1 不架後端，金鑰採 BYOK**：使用者填自己的 Anthropic API key，iPad 存鑰匙圈（桌機提供 session-only 與加密 localStorage 兩檔，明白告知較弱），app 直連 API、SSE 串流。模型分級：opus 主力對話、sonnet 廉價回合、haiku 工具性呼叫。
3. **語音 v1 是按住說話**：Capacitor 原生語音辨識（SFSpeechRecognizer，zh-TW 即時逐字）轉文字進對話；即時語音對話不在 v1。
4. **v2 薄代理路徑預留**：需要計費與帳號時上 Cloudflare Workers 薄代理，客戶端只改 base URL 與認證標頭——BYOK 先行不會把架構畫進死角。
5. **對話迴圈引擎自持，不採用 agent framework**（本項 2026-07-10 已與產品擁有者確認）：主迴圈是自寫的薄引擎（固定五步、純函式加狀態轉移器），直接架在官方 `@anthropic-ai/sdk` 上（瀏覽器直連、SSE 串流、工具呼叫都用原廠件）。評估過的替代品與否決理由——Claude Agent SDK 要 Node 行程與檔案系統，v1 無後端沒地方跑，且其「代理自主用工具」的模型與 ADR-1 對撞；LangGraph.js／LangChain 的圖狀編排是為自主代理設計，我們的迴圈是一條固定直線，換來的只有重依賴；Vercel AI SDK 的供應商抽象擋住費用護欄需要的 usage 欄位與 prompt caching 控制；XState 火力過剩，狀態真的變多再引入不遲。共通判準三條：能在瀏覽器跑、不搶走必須留在程式裡的控制權（工具掛載規則、no-bypass 測試）、依賴極簡。

## 理由

不架後端讓單人四週交付成為可能，也把「金鑰與資料都留在使用者手上」變成隱私賣點。選 Capacitor 而非純 PWA，是因為成敗繫於 Pencil 手感與語音體驗，這兩者需要原生層；選 Capacitor 而非原生重寫，是因為方法論核心與畫布都是 web 技術，一份 codebase 養三個出口。

## 後果

- ADR-7 的前提（宿主一次一問一答）在 app 形態消失，app 可自由做兩段式串流；技能形態內 ADR-7 照舊適用。
- ADR-8 的 subagent 機制在 app 形態換成等價的背景 API 呼叫，且**背景呼叫繼承 ADR-8 的全部約束**——質詰面板的輸出先收斂成一條再過挑戰閘門節流（不得繞過閘門變連珠炮）、旁支拿到的不可信文字仍先走 sanitize 通道（不變式 9）。兩個子代理的提示檔（種子抽取 seed-extractor、一致性檢查 dossier-checker）移入 `assets/prompts/` 兩形態同源共用，提示內容隨 diagrams.json 新欄位（sceneFile、exports、mermaidDraft）更新，詳見 [../03-architecture.md](../03-architecture.md) §7 與 §8。
- O-1 寫盤規則對應到 app 文件沙盒：只寫卷宗目錄，對外靠使用者主動分享匯出。
- BYOK 代表每個 bug 都直接燒使用者的錢，費用護欄（每回合 max_tokens 上限、絕不自動重試、常駐累計費用顯示、單場軟上限、prompt caching）是產品內建機制，定義在 [../03-architecture.md](../03-architecture.md) §4。
- 新增風險承擔：上架審查裁量（v1 以 TestFlight 避開）、zh-TW 語音品質浮動（不可接受時提前上雲端語音辨識，代價是後端提前）、桌機金鑰保管較弱（開放問題）、WKWebView 內 SSE 串流需週 1 真機煙霧測試（[../03-architecture.md](../03-architecture.md) §10 風險 2）。
- Claude Code 技能形態不廢：方法論核心加 mcp_server 續供技能使用，與 app 共用同一套 assets；卷宗跨形態互通只承諾單向遷移（見 [../03-architecture.md](../03-architecture.md) §7）。

## 定稿時的同步動作

依 `docs/decisions/README.md`「推翻不改舊檔、兩邊互相註記」的規範：

1. spec/09 的 ADR-7 條目加狀態行「狀態：適用範圍調整——技能形態照舊，app 形態見 ADR-13（拍板日期）」；ADR-8 條目加同款狀態行。
2. 本條以「背景、決定、理由、後果」格式作為新條目併入 `spec/09-architecture-decisions.md`，並同步更新該檔白話導讀中提及的條目數。
