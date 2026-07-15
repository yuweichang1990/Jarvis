// F3c 命令面板的決定性映射（純函式，不經 LLM）測試。
//
// 白話：命令面板的每一條指令，按下去要做什麼，是一張固定對照表算出來的——
// 同一個指令名永遠得到同一個動作，不是丟給模型猜。這裡驗四條 v1 指令對到正確動作，
// 未知指令一律「不動作」（fail-closed，不亂送、不亂填）。
import { describe, it, expect } from "vitest";
import {
  PALETTE_COMMANDS,
  PALETTE_COPY,
  resolvePaletteAction,
} from "../../src/ui/commandPaletteActions";

describe("resolvePaletteAction 決定性映射（F3c）", () => {
  it("「就畫」→ force-draw 動作", () => {
    expect(resolvePaletteAction("just-draw")).toEqual({ kind: "force-draw" });
  });

  it("「先別畫」→ parked-pause 動作", () => {
    expect(resolvePaletteAction("park-it")).toEqual({ kind: "parked-pause" });
  });

  it("「聊到哪了」→ 把這四個字當一般訊息送出（走既有被問才報進度）", () => {
    expect(resolvePaletteAction("where-were-we")).toEqual({
      kind: "send",
      text: PALETTE_COPY.progressText,
    });
    expect(PALETTE_COPY.progressText).toBe("聊到哪了");
  });

  it("「一次倒給你」→ 只把傾倒說明填進輸入框（不送出）", () => {
    const action = resolvePaletteAction("dump-it-all");
    expect(action.kind).toBe("fill");
    if (action.kind === "fill") expect(action.text).toBe(PALETTE_COPY.dumpFillText);
  });

  it("未知指令 → 不動作（fail-closed）", () => {
    expect(resolvePaletteAction("跳到架構半")).toEqual({ kind: "none" });
    expect(resolvePaletteAction("")).toEqual({ kind: "none" });
    expect(resolvePaletteAction("__whatever__")).toEqual({ kind: "none" });
  });

  it("同一輸入永遠得到同一輸出（決定性）", () => {
    for (const id of ["just-draw", "park-it", "where-were-we", "dump-it-all", "nope"]) {
      expect(resolvePaletteAction(id)).toEqual(resolvePaletteAction(id));
    }
  });

  it("v1 指令清單恰好四條，且「先別畫」標記為需剛交付過圖才可用", () => {
    expect(PALETTE_COMMANDS.map((c) => c.id)).toEqual([
      "just-draw",
      "park-it",
      "where-were-we",
      "dump-it-all",
    ]);
    const park = PALETTE_COMMANDS.find((c) => c.id === "park-it");
    expect(park?.needsParkable).toBe(true);
  });
});
