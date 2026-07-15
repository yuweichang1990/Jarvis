// 五步進度回呼與感知逐字外流（決策 2026-07-12 streaming-optimistic-display）：
//   a. 一般輪步序 sanitize→perceive→gate→save；產圖輪在 save 前多一步 draw；
//   b. 軟上限攔停輪一步都不報、一個字都不外流；
//   c. onReplyDelta「只」接感知呼叫——起草與紀律重寫呼叫的內部文字零外洩；
//   d. collectStream 的 sink 是旁聽者：先轉送再累積，接不接 sink 回傳值完全相同。
import { describe, expect, it } from "vitest";
import { createEngine } from "../../src/engine/index";
import { collectStream } from "../../src/engine/turnSteps";
import type { EngineStreamEvent, TurnStep } from "../../src/engine/types";
import {
  baseState,
  draftEvents,
  HIGH_SIGNAL,
  LOW_SIGNAL,
  makeDeps,
  MERMAID_DRAFT,
  perceptionEvents,
} from "./helpers";

const INPUT_TEXT = "我跟我太太兩個人都會花錢，想一起記帳。";

interface Captured {
  steps: TurnStep[];
  deltas: string[];
}

function capture(): Captured & {
  hooks: { onProgress: (s: TurnStep) => void; onReplyDelta: (d: string) => void };
} {
  const steps: TurnStep[] = [];
  const deltas: string[] = [];
  return {
    steps,
    deltas,
    hooks: {
      onProgress: (s) => steps.push(s),
      onReplyDelta: (d) => deltas.push(d),
    },
  };
}

describe("五步進度回呼（onProgress）", () => {
  it("一般輪（不產圖）：步序恰為 sanitize→perceive→gate→save，沒有 draw", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)]);
    const cap = capture();
    await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT, ...cap.hooks });
    expect(cap.steps).toEqual(["sanitize", "perceive", "gate", "save"]);
  });

  it("產圖輪：draw 出現在 gate 之後、save 之前", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const cap = capture();
    await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT, ...cap.hooks });
    expect(cap.steps).toEqual(["sanitize", "perceive", "gate", "draw", "save"]);
  });

  it("軟上限攔停輪：一步都不報、一個字都不外流（引擎沒踏進任何一步）", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)], { exceeded: true });
    const cap = capture();
    const r = await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT, ...cap.hooks });
    expect(cap.steps).toEqual([]);
    expect(cap.deltas).toEqual([]);
    expect(r.reply).toContain("要繼續嗎");
    expect(b.api.calls).toHaveLength(0);
  });

  it("不接回呼也照常跑完（選填、主流程不變）", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)]);
    const r = await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT });
    expect(r.reply).toContain("你太太也會用這個 App 嗎？");
  });
});

describe("感知逐字外流（onReplyDelta）：只接感知呼叫", () => {
  it("感知回覆逐段轉送、順序不變；起草呼叫的內部文字零外洩", async () => {
    const perceptionScript: EngineStreamEvent[] = [
      { kind: "text_delta", textDelta: "聽起來" },
      { kind: "text_delta", textDelta: "是記帳的痛。" },
      { kind: "tool_call", toolCall: { name: "report_signals", input: HIGH_SIGNAL } },
      { kind: "done" },
    ];
    const draftScript: EngineStreamEvent[] = [
      { kind: "text_delta", textDelta: "起草內心話：先畫節點再畫線" },
      ...draftEvents(MERMAID_DRAFT),
    ];
    const b = makeDeps([perceptionScript, draftScript]);
    const cap = capture();
    await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT, ...cap.hooks });
    expect(cap.deltas).toEqual(["聽起來", "是記帳的痛。"]);
    expect(cap.deltas.join("")).not.toContain("起草內心話");
  });

  it("紀律重寫輪：外流的只有改寫前的感知原文，重寫呼叫的文字零外洩；定稿是重寫後那句", async () => {
    const violating = "誰會用？多久記一次？"; // 兩個問句 → FR-1 blocking，觸發重寫
    const rewritten = "先聊聊誰會用這個帳本。";
    const b = makeDeps([
      perceptionEvents(LOW_SIGNAL, violating),
      [{ kind: "text_delta", textDelta: rewritten }, { kind: "done" }],
    ]);
    const cap = capture();
    const r = await createEngine(b.deps).runTurn(baseState(), { userText: INPUT_TEXT, ...cap.hooks });
    expect(cap.deltas.join("")).toBe(violating); // 樂觀顯示：暫定稿有外流
    expect(cap.deltas.join("")).not.toContain(rewritten); // 重寫呼叫零外洩
    expect(r.reply).toBe(rewritten); // 定稿以 TurnResult.reply 為準（呼叫端 reconcile）
    expect(b.api.calls).toHaveLength(2); // 感知＋重寫，各一次
  });
});

describe("回呼隔離（G1-4）：UI hook 丟例外不得毀掉整輪", () => {
  it("onProgress 每步都丟例外：產圖輪照常走完（含 commit 與存狀態）、只記一次 progress_hook_error", async () => {
    const b = makeDeps([perceptionEvents(HIGH_SIGNAL), draftEvents(MERMAID_DRAFT)]);
    const r = await createEngine(b.deps).runTurn(baseState(), {
      userText: INPUT_TEXT,
      onProgress: () => {
        throw new Error("UI hook boom");
      },
    });
    expect(r.reply).toContain("畫在右邊"); // commit 之後的 save 步 hook 也炸不掉整輪
    expect(b.dossier.commits).toHaveLength(1);
    expect(b.dossier.sessions).toHaveLength(1);
    const hookErrors = b.logs.filter((l) => l.event === "progress_hook_error");
    expect(hookErrors).toHaveLength(1); // 每輪至多記一次，不洗版
    expect(hookErrors[0].detail).toContain("UI hook boom");
  });

  it("onReplyDelta 丟例外：串流照收、定稿與訊號不受影響", async () => {
    const b = makeDeps([perceptionEvents(LOW_SIGNAL)]);
    const r = await createEngine(b.deps).runTurn(baseState(), {
      userText: INPUT_TEXT,
      onReplyDelta: () => {
        throw new Error("delta hook boom");
      },
    });
    expect(r.reply).toContain("你太太也會用這個 App 嗎？");
    expect(r.signal).toEqual(LOW_SIGNAL);
    expect(b.logs.filter((l) => l.event === "progress_hook_error")).toHaveLength(1);
  });
});

describe("collectStream 的 sink（先轉送、再累積）", () => {
  const EVENTS: EngineStreamEvent[] = [
    { kind: "text_delta", textDelta: "第一段" },
    { kind: "text_delta", textDelta: "" }, // 空增量不轉送（也不影響累積）
    { kind: "tool_call", toolCall: { name: "report_signals", input: LOW_SIGNAL } },
    { kind: "text_delta", textDelta: "第二段" },
    { kind: "done" },
  ];

  async function* stream(): AsyncIterable<EngineStreamEvent> {
    for (const e of EVENTS) yield e;
  }

  it("sink 依序收到每段非空增量；回傳值與不接 sink 完全相同", async () => {
    const seen: string[] = [];
    const withSink = await collectStream(stream(), (d) => seen.push(d));
    const withoutSink = await collectStream(stream());
    expect(seen).toEqual(["第一段", "第二段"]);
    expect(withSink).toEqual(withoutSink);
    expect(withSink.text).toBe("第一段第二段");
    expect(withSink.toolCalls).toEqual([{ name: "report_signals", input: LOW_SIGNAL }]);
  });

  it("先轉送再累積：sink 收到第 n 段時，前 n-1 段已累積、第 n 段還沒併入", async () => {
    const snapshots: string[] = [];
    let acc = "";
    await collectStream(stream(), (d) => {
      snapshots.push(acc); // collectStream 尚未把 d 併入它自己的 text（旁證：外部重建）
      acc += d;
    });
    expect(snapshots).toEqual(["", "第一段"]);
  });
});
