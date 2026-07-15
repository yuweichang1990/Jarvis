// F3c 命令面板的決定性核心（純資料＋純函式，不經 LLM）。
//
// 白話：命令面板收的是「熟手想快點做某件事」的四條捷徑。按下哪一條要做什麼，
// 由這張固定對照表算出來——同一個指令名永遠得到同一個動作，決定性、可單元測試，
// 絕不把「按了要幹嘛」交給模型猜（產品鐵律：決策留在腳本、不外包給 LLM）。
//
// 明確不做（記 deferred，決策 2026-07-15 expert-fast-lane）：階段跳轉指令
// （例如「跳到架構半」）。階段推進靠感知不靠宣告（不變式 11），所以命令面板
// 不提供任何「直接切到某階段」的指令；未知指令一律回「不動作」（fail-closed）。

/** v1 四條指令的機器識別碼。 */
export type PaletteCommandId = "just-draw" | "park-it" | "where-were-we" | "dump-it-all";

/**
 * 指令解算出的動作（決定性映射的輸出）。面板本身不執行，交還給呼叫端（ChatPanel）落地：
 *   - force-draw／parked-pause：等同雙鍵「就畫」「先別畫」，把當前輸入框內容連旗標送出；
 *   - send：把固定文字當一般訊息送出（「聊到哪了」＝那四個字，走既有被問才報進度）；
 *   - fill：只把文字填進輸入框、不送出（「一次倒給你」＝先鋪好傾倒提示，讓人接著打）；
 *   - none：未知指令，fail-closed 不動作。
 */
export type PaletteAction =
  | { kind: "force-draw" }
  | { kind: "parked-pause" }
  | { kind: "send"; text: string }
  | { kind: "fill"; text: string }
  | { kind: "none" };

/** 面板文案與固定文字（zh-TW 白話；不宣告任何模式切換）。 */
export const PALETTE_COPY = {
  title: "指令",
  hint: "挑一個，或按 Esc 收起。",
  /** 「聊到哪了」送出的固定訊息（就這四個字，走既有被問才報進度）。 */
  progressText: "聊到哪了",
  /** 「一次倒給你」填進輸入框的傾倒提示（不自動送出，讓人接著打）。 */
  dumpFillText:
    "（想到什麼就一口氣全打進來，不用分段、不用怕亂——我會一次全吸收，再跟你對一遍我聽到什麼。）",
} as const;

/** 一條指令的展示定義（面板用）。needsParkable＝要「剛交付過一張圖」才可用（先別畫）。 */
export interface PaletteCommandDef {
  id: PaletteCommandId;
  label: string;
  desc: string;
  needsParkable?: boolean;
}

/** v1 指令清單（固定順序＝面板顯示順序，確保決定性與可測）。 */
export const PALETTE_COMMANDS: readonly PaletteCommandDef[] = [
  { id: "just-draw", label: "就畫", desc: "跳過續問，照目前聊到的先出一張。" },
  { id: "park-it", label: "先別畫", desc: "剛那張圖先放著，回到聊。", needsParkable: true },
  { id: "where-were-we", label: "聊到哪了", desc: "幫我盤點目前聊到哪、還缺什麼。" },
  { id: "dump-it-all", label: "一次倒給你", desc: "先把傾倒提示填進輸入框，讓你一口氣打。" },
];

/**
 * 決定性映射（純函式）：指令 id → 動作。未知 id 一律回 none（fail-closed）。
 * 這是命令面板「按下要做什麼」的單一權威，不經 LLM。
 */
export function resolvePaletteAction(id: string): PaletteAction {
  switch (id) {
    case "just-draw":
      return { kind: "force-draw" };
    case "park-it":
      return { kind: "parked-pause" };
    case "where-were-we":
      return { kind: "send", text: PALETTE_COPY.progressText };
    case "dump-it-all":
      return { kind: "fill", text: PALETTE_COPY.dumpFillText };
    default:
      return { kind: "none" };
  }
}
