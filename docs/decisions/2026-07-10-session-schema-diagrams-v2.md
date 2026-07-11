# session schema 擴充：圖條目 v2 並收與 lastSceneDigest 存放欄（審查追補）

## 背景

T-15（對話迴圈引擎）要把「這場對談畫過哪些圖」存進 `.design/session.json`。ADR-12 之後圖的正本是場景 JSON，圖條目需要記場景檔路徑與語意鍵等新欄位（DiagramEntry v2，正典在 spec/08 §8.9 與 03-interfaces §2）；但既有 `assets/schemas/session.schema.json` 只認舊版（v1）條目形狀。若直接改成只認 v2，所有既有卷宗立刻驗不過，違反「舊卷宗不改動即通過」的向後相容原則；不改則引擎存狀態這一步（五步之五）無法過 schema 驗證——fail-closed 之下等於永遠存不了。

## 決定

`session.schema.json` 的 diagrams 欄位改為**兩形並收**（v1 舊條目與 v2 DiagramEntry 皆合法），另加選填欄位 `lastSceneDigest` 作為場景摘要的存放位（其內容形狀的權威仍是 `scene-digest.schema.json`，session schema 只掛存放點不重定義）。全 repo pytest 583 條與 ajv 6/6 驗證零破壞。

## 理由

這是既有拍板（ADR-12 場景真相源＋單向遷移「舊卷宗原樣保留」）的忠實補完，不是新方向：v1 條目續存是單向遷移策略的必然要求，v2 條目是引擎落實 FR-24 的必要欄位。替代方案「另立第二份 session schema 給 app 形態」被捨棄——兩形態共用資產是 FR-28 的硬原則，一份 schema 兩形並收比雙軌檔案誠實。此決定由主 agent 依 T-15 實作需要裁決記錄，供產品擁有者事後知悉；若有異議可推翻（依本目錄規範另立新紀錄互相註記）。
