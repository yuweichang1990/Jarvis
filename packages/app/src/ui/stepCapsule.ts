// 進度膠囊（決策 2026-07-12 streaming-optimistic-display）：五步進度的拍板句。
//
// 白話：AI 回合中的那枚小藥丸不再只寫「思考中」，而是照引擎走到哪一步換句話。
// 四句是拍板文案，逐字照用、不得改寫。
//
// 型別防火牆（不變式：只顯示步驟，永不顯示分數）：這裡的函式只收 TurnStep 一個窄型別，
// 型別上不可能接到 axisMaturity 或任何成熟度分數；句子本身也不含數字、不含
// 「架構／意圖／模式／階段」這類內部名詞（不變式 11：不宣告模式切換）。
import type { TurnStep } from "jarvis-core/src/engine";

/** 拍板文案（sanitize 與 perceive 共用第一句；draw 只在真的進產圖步才會出現）。 */
const STEP_LABELS: Readonly<Record<TurnStep, string>> = {
  sanitize: "正在讀你剛說的",
  perceive: "正在讀你剛說的",
  gate: "在想這需要哪張圖",
  draw: "動筆中",
  save: "記進卷宗",
};

/** 純函式：步名 → 膠囊句（同輸入永遠同輸出）。 */
export function stepLabel(step: TurnStep): string {
  return STEP_LABELS[step];
}
