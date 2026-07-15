# 決策紀錄（Decisions）

> 這個資料夾記錄「討論過程中產品擁有者拍板的重要決策」，讓未來的人（包括 AI 助理）不用翻對話紀錄就能知道「當時決定了什麼、為什麼」。

## 分工：什麼記在這裡、什麼記在 spec

- **記在這裡**：產品與流程類決策——例如命名、定位、repo 整理方式、技術棧偏好、工作流程約定。
- **記在 `spec/09-architecture-decisions.md`（ADR）**：架構類決策——例如「選圖為什麼要在 LLM 之外」這種影響系統結構的技術決定。

判斷方式：這個決定會不會改變系統的長相或行為？會 → spec/09；不會（但影響我們怎麼工作、怎麼稱呼、怎麼取捨）→ 這裡。

## 格式規範

- **一個決策一個檔**，檔名 `YYYY-MM-DD-<slug>.md`（日期＝拍板日，slug 用短的英文連字號）。
- 內容三段，都用白話寫：
  1. **背景**：當時面對什麼問題或選擇。
  2. **決定**：拍板了什麼（一句話講得完最好）。
  3. **理由**：為什麼這樣選（含捨棄了什麼替代方案，如果有）。
- 決策若日後被推翻，**不改舊檔**：新開一筆記錄新決定，並在兩邊互相註記。

## 索引

| 日期 | 決策 | 檔案 |
|---|---|---|
| 2026-07-03 | repo 清理、技術棧、open-questions 全收、技能命名 `jarvis`、產品定位 | [2026-07-03-repo-cleanup-and-naming.md](2026-07-03-repo-cleanup-and-naming.md) |
| 2026-07-04 | 核准開發計畫 PLAN、目錄配置 `src/jarvis/`、mmdc 真渲染、O-3 設計階段結束 | [2026-07-04-plan-approval-and-tooling.md](2026-07-04-plan-approval-and-tooling.md) |
| 2026-07-04 | 定位原則：把設計聊清楚——可給建議，絕不替拍板、不跳過討論、不寫程式 | [2026-07-04-design-not-code-principle.md](2026-07-04-design-not-code-principle.md) |
| 2026-07-04 | 存活許願裁決：A 建議條款、B 質詰同意一場一次、C 語意級版面——做；D 死線護航——不做 | [2026-07-04-wishlist-rulings.md](2026-07-04-wishlist-rulings.md) |
| 2026-07-04 | 授權定為 MIT；冷啟動前五建議＋安全修繕全數執行、spec 漂移補帳 | [2026-07-04-license-and-onboarding.md](2026-07-04-license-and-onboarding.md) |
| 2026-07-10 | 流程缺口總檢 27 條拍板：現在補 13、v1 後補 7、明確不補 7 | [2026-07-10-process-gap-rulings.md](2026-07-10-process-gap-rulings.md) |
| 2026-07-10 | ADR-12、13、14 整包拍板；ADR-12 全形態一步到位、FR-19 機制升必、六項連帶表態 | [2026-07-10-adr-12-13-14-ratification.md](2026-07-10-adr-12-13-14-ratification.md) |
| 2026-07-10 | ApiClient 用量介面補快取寫入計費欄位（審查追補，主 agent 裁決、待擁有者知悉） | [2026-07-10-apiclient-cache-write-billing.md](2026-07-10-apiclient-cache-write-billing.md) |
| 2026-07-10 | session schema 圖條目 v1/v2 並收＋lastSceneDigest 存放欄（審查追補，主 agent 裁決、待擁有者知悉） | [2026-07-10-session-schema-diagrams-v2.md](2026-07-10-session-schema-diagrams-v2.md) |
| 2026-07-10 | report_signals 補 tension／challengeAnswered 欄位，補完 app 形態質詰生命週期（審查追補，主 agent 裁決、待擁有者知悉） | [2026-07-10-report-signals-tension.md](2026-07-10-report-signals-tension.md) |
| 2026-07-11 | 三平台指示：支援 Windows／Android／iOS、共用部分抽平台移植層、Android 提前、Windows 殼另立 ADR-15 | [2026-07-11-three-platform-mandate.md](2026-07-11-three-platform-mandate.md) |
| 2026-07-12 | 按 99 號調研報告落地第一批表達層功能（七項）；狀態外化光譜等留待原型驗證 | [2026-07-12-expression-layer-batch1.md](2026-07-12-expression-layer-batch1.md) |
| 2026-07-12 | 收場峰終重排：照實列缺不刪，最後一句改為成就＋低門檻下一步鉤子 | [2026-07-12-closing-peak-end-reorder.md](2026-07-12-closing-peak-end-reorder.md) |
| 2026-07-12 | ScenePort 改可等待契約啟用分批上畫；中斷照實保存當下畫布 | [2026-07-12-sceneport-async-batch-draw.md](2026-07-12-sceneport-async-batch-draw.md) |
| 2026-07-12 | 缺金鑰引路：驗鑰通過即自動續送一次（延遲執行，非自動重試） | [2026-07-12-key-onboarding-auto-resume.md](2026-07-12-key-onboarding-auto-resume.md) |
| 2026-07-12 | 錯誤白話翻譯層：原文進日誌、白話進對話，決定性映射 fail-closed | [2026-07-12-error-plain-language-layer.md](2026-07-12-error-plain-language-layer.md) |
| 2026-07-12 | 收回佈景主題 v1 豁免：外觀偏好接深色模式、三層 token、慣用手最小鏡像 | [2026-07-12-revoke-theme-exemption.md](2026-07-12-revoke-theme-exemption.md) |
| 2026-07-12 | 費用晶片參數：一檔加 5 美元、八成轉黃、超限或估價失敗亮紅 | [2026-07-12-cost-chip-parameters.md](2026-07-12-cost-chip-parameters.md) |
| 2026-07-12 | 逐字串流採樂觀顯示，紀律改寫時整段替換；膠囊四句定稿 | [2026-07-12-streaming-optimistic-display.md](2026-07-12-streaming-optimistic-display.md) |
| 2026-07-15 | 費用累計跨重載持久化：白名單五欄、帳綁卷宗、壞資料歸零、已同意上限一起還原（D3 提案，待擁有者驗收） | [2026-07-15-cost-ledger-persistence.md](2026-07-15-cost-ledger-persistence.md) |
| 2026-07-15 | 降生儀式補完：主軸線壓軸（最長箭頭鏈規則）、幽靈游標、改圖只有變動處動起來；reduced-motion 一次到位（F2 派工，待擁有者驗收） | [2026-07-15-birth-ritual-reveal.md](2026-07-15-birth-ritual-reveal.md) |
| 2026-07-15 | 狀態外化光譜：三檔自選（不顯示／角落白話／微儀表）、預設不顯示、九句話術定稿、質詰熄燈、進度與異常分離（F1，待擁有者驗收） | [2026-07-15-status-externalization-spectrum.md](2026-07-15-status-externalization-spectrum.md) |
| 2026-07-15 | 熟手快車道：傾倒門檻與話術寫死腳本、就畫／先別畫雙鍵各有可用性條件、先別畫採輕量停車旗標不持久化、跳階段刻意不做（F3，待擁有者驗收） | [2026-07-15-expert-fast-lane.md](2026-07-15-expert-fast-lane.md) |
| 2026-07-15 | 元件戶口名簿最小版：名簿定第七份 schema、entityKey 決定性推導、簽名色純由鍵算、誕生時上妝不事後偵測、改名同步縮界（F4，待擁有者驗收） | [2026-07-15-entity-registry.md](2026-07-15-entity-registry.md) |
