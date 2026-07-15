// D1f 回歸測試：session 投影鍵表必須與 session.schema.json 的欄位集合同步。
//
// 白話：引擎第五步存狀態時，只把「鍵表上有列的欄位」投影進 session.json；
// schema 加了新欄（例如 D7 的 turnSignals）而鍵表沒同步加，那個欄位就會在
// 第一次 saveSession 整份重寫時被無警告抹掉——技能形態累積的逐輪基準首當其衝。
// 這裡三道鎖：單元（投影不掉欄）、同步鎖（鍵表對齊 schema）、端到端（開卷續聊不抹資料）。

import { describe, expect, it } from "vitest";
import sessionSchema from "../../../../assets/schemas/session.schema.json";
import { createEngine } from "../../src/engine/index";
import { sessionProjection } from "../../src/engine/turnSteps";
import type { SessionState } from "../../src/engine/types";
import { baseState, makeDeps, perceptionEvents } from "./helpers";

/** 技能形態（D7）已累積兩筆逐輪訊號的樣本：app 引擎不產生新 turnSignals，必須原樣透傳。 */
const TURN_SIGNALS = [
  {
    turn: 1,
    phase: "intent_open",
    axisMaturity: { problemAndAudience: 0.3, userFlow: 0.1, businessValue: 0.1 },
  },
  {
    turn: 2,
    phase: "intent_clarify",
    axisMaturity: { problemAndAudience: 0.5, userFlow: 0.3, businessValue: 0.2 },
    intentCategory: "who_or_pain",
  },
];

/** 帶著既有 turnSignals 的會談狀態（模擬從技能形態卷宗讀回的 session.json）。 */
function stateWithTurnSignals(): SessionState {
  return baseState({ turnSignals: structuredClone(TURN_SIGNALS) } as Partial<SessionState>);
}

describe("session 投影與 schema 欄位同步（D1f）", () => {
  it("turnSignals 過投影不消失：既有值原樣保留", () => {
    const projection = sessionProjection(stateWithTurnSignals());
    expect(projection.turnSignals).toEqual(TURN_SIGNALS);
  });

  it("同步鎖：schema 的每個欄位都通得過投影，且投影不多寫 schema 不認得的鍵", () => {
    const schemaKeys = Object.keys(
      (sessionSchema as { properties: Record<string, unknown> }).properties,
    );
    // 每個 schema 欄位都塞一個「有定義」的假值——投影只看有沒有值，不驗形狀
    // （形狀驗證是 validate() 的事，在存狀態前另外把關）。
    const full = Object.fromEntries(schemaKeys.map((k) => [k, `值:${k}`]));
    const projection = sessionProjection(full as unknown as SessionState);
    expect(Object.keys(projection).sort()).toEqual([...schemaKeys].sort());
  });

  it("端到端：開卷續聊的第一輪 saveSession 不抹掉技能形態累積的 turnSignals", async () => {
    const b = makeDeps([perceptionEvents()]);
    await createEngine(b.deps).runTurn(stateWithTurnSignals(), { userText: "接著上次聊。" });
    // 投影須通過 session schema 驗證才會寫入——sessions 有一筆即代表 turnSignals 沒把驗證弄壞
    expect(b.dossier.sessions).toHaveLength(1);
    expect(b.dossier.sessions[0].projection.turnSignals).toEqual(TURN_SIGNALS);
  });
});
