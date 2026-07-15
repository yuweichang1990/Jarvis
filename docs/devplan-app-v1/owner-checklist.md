# 待產品擁有者操作清單（2026-07-11 彙整）

這一頁是機器側全部收工後，剩下**只有你本人能做**的事，照順序做完 v1 就能發版。每一項都寫清楚「做什麼、拿什麼工具、判準是什麼」，做完可以直接把結果回貼給任何一個新的工作階段接續。

## A. 先驗證再花大錢：桌機十分鐘試用（不需要 Mac）

1. repo 根目錄跑 `npm install`（若還沒跑過）→ `npm run dev --workspace packages/app`，瀏覽器開它給的網址。
2. 進設定頁貼上你的 Anthropic API 金鑰、按「測試連線」——五種結果話術會告訴你狀態；成功後就能在對談面板真的聊、看它畫圖、翻檔案櫃。
3. 這一步的目的：在花 Apple 開發者帳號與真機時間之前，先確認產品「靈魂」（對談口吻、選圖、卷宗）符合你的期待。有不對勁直接記下來開新對話修。

## B. golden set 真模型比對（T-16 收尾，約 1 美元）

- 指令：設好環境變數 `ANTHROPIC_API_KEY` 後在 repo 根目錄跑 `npm run golden:replay:live`。
- 判準：報告（tools/golden-replay/out/）三軸與技能形態基準差距每軸 ≤0.1、達標輪次一致；超容差就記下報告路徑，開新對話依 [golden-replay-notes.md](./golden-replay-notes.md) §6 調校提示配方。

## C. 真機鏈（需要一台 Mac 與一台 iPad）

照順序，全部步驟文件都寫好了：

1. **裝機（T-05 後半）**：照 [spike-notes.md](./spike-notes.md) §7——Mac 上 build → `npx cap sync ios` → pod install → Xcode 簽署 → iPad 裝機。
2. **Pencil 手感六判準（T-06，go/no-go 閘門）**：app 開 `#/spike`，照 spike-notes §5 的矩陣兩案各畫幾分鐘逐格填表；六判準見 01-goals 第 8 章。**pen-only 擇一結論由你親簽**（拍板規定）；任一前五項不過 → 三天內依 ADR-14 備案段拍板退路。
3. **WKWebView 煙霧測試（T-07）**：真機 app 主頁貼測試金鑰跑一輪對談——串流逐字有出、有畫圖即通過（這就是 SSE＋工具呼叫的煙霧驗證）；若失敗，把畫面訊息回貼，多半是 CapacitorHttp／CORS 設定要調（ApiClient 檔頭有註記待驗項）。
4. **語音真機驗收（T-27 後半）**：照 spike-notes §9——先在 Xcode 專案補兩條 Info.plist 權限描述，口述十句記帳語句＋四條失敗分支各試一次。
5. **真機專屬合約**：跑 packages/app/e2e/dossier-writer.contract.spec.ts 裡標 skip 的三條（iOS rename 語意——程式側已做防禦性寫法，這裡是最終確認）；並確認 Keychain 外掛裝上後鑰匙圈項目沒出現在 iCloud 鑰匙圈（T-20 註記）。

## D. 發版行政（T-08，可與 C 並行）

1. Apple 開發者帳號與簽署憑證就緒。
2. 隱私政策頁上線：文案草稿在 [privacy-policy-draft.md](./privacy-policy-draft.md)，內有四處【待擁有者確認】要填（日期、聯絡方式等），放 GitHub Pages 之類靜態頁即可，URL 填進 App Store Connect「App 資訊」的隱私政策欄。
3. 內部測試員：把預定裝機的非開發成員加入 App Store Connect 團隊。

## E. 發版與最終驗收（T-28 → T-29 → T-30）

- **T-28 檢查清單**：機器側前置已備——全套測試綠（core 378、app 374、arch 43、e2e 19、pytest 583）、release note 素材在兩份快照；真機項（六判準抽驗、BYOK 錯誤路徑、離線開檔）做完 C 就有答案；版本號與 tag 待 commit 後打。
- **T-29 TestFlight**：build 打 tag、至少一位非開發成員裝機成功。
- **T-30 自我狗糧**：用 jarvis 規劃一個真專案走完全程，卷宗拿給沒參與的人讀；順帶把兩個暫定值（場景摘要門檻 300、感知容差 0.1）依實測定案回寫 04-data §7。

## F. 四則審查追補決策，請過目（皆為既有拍板的忠實補完，有異議可推翻）

| 決策 | 一句話 |
|---|---|
| [快取寫入計費](../decisions/2026-07-10-apiclient-cache-write-billing.md) | 用量估價補「寫快取」欄位（1.25 倍），護欄不再低估 |
| [session 圖條目 v1/v2 並收](../decisions/2026-07-10-session-schema-diagrams-v2.md) | 舊卷宗照過、新引擎能存場景真相源條目 |
| [感知工具補張力欄位](../decisions/2026-07-10-report-signals-tension.md) | 補完質詰生命週期——沒有它「會反問的副駕」永遠不發動 |
| （T-20 內含）429 限流話術 | 「被暫時限流」與「額度不足」分開講，不誤導使用者去加值 |

## G. 機器側遺留小卡（不擋發版，擇期開新對話處理）

~~分批上畫節奏接引擎（ScenePort 改非同步契約）~~（2026-07-12 已完成，見 [sceneport-async-batch-draw 決策](../decisions/2026-07-12-sceneport-async-batch-draw.md)）、~~引擎 AbortSignal（真掐斷串流）~~（2026-07-15 已完成，D1：runTurn 加選填 signal（不傳照舊、向後相容），沿注入的 ApiClient 介面一路交給官方 SDK 的 per-request AbortSignal——面板卸載時對 api.anthropic.com 的串流真的斷線，BYOK 的 token 不再白燒；五條中止語意各有測試：SDK 收到同一顆 signal、中止後零事件流入引擎、已收 token 照實入帳、中止不當 API 失敗處理（不觸發錯誤保底話術）、中止後下一句照常可送；中止的收手點只到「起草串流結束後、上畫開始前」為止——一旦開始上畫，畫布是真相源，該輪照常落盤入帳（drawCommit 刻意不再看哨）；目前唯一會按下取消的路徑是面板卸載，使用者可按的停止鍵屬產品決策、本卡未新增 UI）、~~CI 秘密掃描工具（gitleaks 類）~~（2026-07-15 已完成：根目錄 `.gitleaks.toml`（預設規則＋sk-ant- 自訂規則＋逐條附理由的白名單）＋ CI workflow `secret-scan.yml` ＋本機指令 `npm run scan:secrets`，工作樹與 49 個 commit 歷史實掃零發現）、~~diagrams.json 格式收斂（mermaidDraft 欄位）~~（2026-07-15 已完成，D6：遷移升級條目時把原 .mmd 路徑顯式寫入 mermaidDraft，讀取端優先讀欄位、無欄位回退「同 basename .mmd 在磁碟」舊慣例，路徑過與 sceneFile 同級的 safeManifestKey 防線，見 04-data §3.1）、~~技能形態落盤每輪感知訊號（建立逐輪基準）~~（2026-07-15 已完成，D7：session.schema.json 加選填 `turnSignals` 陣列（每輪三軸分數＋phase，additive、舊卷宗照過），Python 寫入器每輪追加、壞軌跡比照壞 JSON 丟棄重來；golden replay 逐輪基準自此可累積，見 golden-replay-notes §8）、續畫完成後卷宗不回寫（D8 查證 A4）：按「讓它畫完」補完的是畫布，卷宗不會跟著更新——卷宗裡存的仍是中斷那一拍的半張圖，要等這張圖下次再被 jarvis 畫過（引擎同輪落盤）才會自動修正。原因是「寫卷宗」只發生在引擎回合裡，續畫是畫布側的動作、不經引擎回合；要修得動引擎的落盤時序，先記下界線（程式側註記在 `packages/app/src/scene-bridge/resumeDrawing.ts` 檔頭）。
