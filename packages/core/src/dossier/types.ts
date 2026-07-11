// DossierWriter 核心型別（T-18）。正典是 docs/devplan-app-v1/03-interfaces.md §3.8
// 的 DossierWritePlan 與四個純函式簽名；欄位形狀對照 04-data §2、§3.1、§3.3。
//
// 與正典（§3.8 的 DossierWritePlan 片段）的偏差（皆為「選填、additive、向後相容」，
// 逐條在此標明，理由見 index.ts 檔頭與交付報告）：
//  - intentMd／architectureMd：§3.8 片段未列，但 02-components §4 關係表第 14 列明訂
//    引擎把「敘事段」交給寫入器，且直譯自 dossier.py 的 intent_md／architecture_md 自由
//    文字。渲染時放在結構化區塊之前（Python 版行為）。
//  - contradictions／openChallenges：§3.8 片段未列。dossier.py 以獨立入參處理它們且有
//    專屬的手動驗證與錯誤訊息；openChallenges 帶 userResponse（session.schema.json 的
//    challenge $def 不允許此欄位，additionalProperties:false），故不能折進 session.challenges，
//    保留為頂層欄位最忠實。
//  - existingIntentNarrative：純函式化 dossier.py「敘事段防清空」守門的必要輸入——原版
//    讀磁碟上既有 intent.md，validatePlan 是純函式不碰磁碟，改由引擎讀盤後填入此快照。
//  - lastUpdated：FR-39 README 最後更新日；注入以保渲染決定性（純函式不讀時鐘）。
//  - session 為選填：§3.8 標必填，但直譯的多數測資（cards-only、diagrams-only）不帶
//    session；缺 session 時跳過 session 驗證，fail-closed 行為不變。
//  - diagrams 累積契約（審查 M3）：.design/diagrams.json 的「累積」由引擎的 SessionState
//    維護，plan.diagrams 必須是「全量累積集」（這份卷宗至今的所有圖），不是本輪的新增
//    增量——renderReadme 與 diagrams.json 都把它當完整清單渲染，落盤層不做讀盤合併
//    （原 dossier.py 是讀盤累積，改為純函式後累積上移到引擎；同義說明見 03-interfaces §3.8）。

import type { CatalogEntry } from "../router";

export type { CatalogEntry };

/** 三類卡片（04-data §3.3）；value 卡必填 status，howToVerify／doneLooksLike 選填。 */
export interface Card {
  type: "intent" | "flow" | "value";
  title: string;
  body?: string;
  unresolvedFields?: string[];
  status?: "assumption" | "validated";
  howToVerify?: string;
  doneLooksLike?: string;
}

/** 矛盾點名（形狀同 session.schema.json 的 contradiction $def）。 */
export interface Contradiction {
  description: string;
  resolved: boolean;
  axis?: "problemAndAudience" | "userFlow" | "businessValue";
}

/** 質詰（比 session.challenge 多一個選填 userResponse，供「已回應質詰」渲染）。 */
export interface OpenChallenge {
  angle: string;
  severity: "low" | "medium" | "high";
  answered: boolean;
  userResponse?: string;
}

/** FR-36 輕量 ADR 三段結構的一筆決策。 */
export interface Decision {
  background: string; // 背景：當時在選什麼
  options: string; // 選項：含被否方案與為何否
  consequences: string; // 後果：選了之後要承擔什麼
}

/** FR-42 詞彙表一條；speculative=true 表示 AI 萃取後標「推測」。 */
export interface GlossaryItem {
  term: string;
  meaning: string;
  speculative: boolean;
}

/** FR-38 回改留痕：對某檔某條目的一行變更註記。 */
export interface Amendment {
  file: string;
  note: string;
}

/** 卷宗 diagrams.json 的一條紀錄（04-data §3.1）。 */
export interface DiagramEntry {
  catalogId: string;
  name: string; // 中文名，同時充當 FR-40 的「標題」（每張圖必帶）
  sceneFile: string; // 場景檔相對路徑（編輯真相源）
  exports: { svg: string; png?: string };
  mermaidDraft?: string; // AI 草稿留檔路徑，僅供追溯
  approxNote?: string; // 近似圖必填的出生紀錄（ADR-12）
}

/** 一輪要寫的所有東西，先集齊再驗（03-interfaces §3.8，偏差見檔頭）。 */
export interface DossierWritePlan {
  dossierRoot: string;
  intentMd?: string;
  architectureMd?: string;
  existingIntentNarrative?: string;
  lastUpdated?: string;
  cards?: Card[];
  contradictions?: Contradiction[];
  diagrams?: DiagramEntry[];
  decisions?: Decision[];
  openChallenges?: OpenChallenge[];
  constraints?: string[];
  glossary?: GlossaryItem[];
  amendments?: Amendment[];
  // SessionState：validatePlan 原樣交給 validate(x, "session")，本層不預設其形狀。
  session?: unknown;
}
