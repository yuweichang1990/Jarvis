// @vitest-environment jsdom
//
// T-27 整合測試（FR-20、FR-21，不變式 15）：語音辨識稿經 fillPendingText 落入輸入框、
// 使用者確認送出後，文字在進模型前必過 core sanitize——夾帶零寬字元的口述文字，
// 到達（假）ApiClient 時零寬字元已被清掉。清洗點在引擎第一步，不在 VoiceInput
// （VoiceInput 明訂不做清洗，02-components §3.11），本測試鎖的是整條交付鏈。
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { act, createRef } from "react";

// 手動 act() 需要明示測試環境支援（RTL 的 fireEvent 內建處理，這裡有裸 act 呼叫）。
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createEngine } from "jarvis-core";
import type { ApiPort, EngineDeps, SessionState } from "jarvis-core";
import { ChatPanel } from "../../src/ui/ChatPanel";
import type { ChatPanelHandle, ChatTurnRunner } from "../../src/ui/chatPanelTypes";

afterEach(cleanup);

const ZERO_WIDTH = "​"; // 零寬空白：sanitize 必清的控制／零寬字元類
const RAW_VOICE_TEXT = `我想${ZERO_WIDTH}做一個全家記帳${ZERO_WIDTH} App`;
const CLEAN_VOICE_TEXT = "我想做一個全家記帳 App";

describe("語音交付鏈 × 真引擎（辨識稿 → 輸入框 → 確認送出 → sanitize → 模型）", () => {
  it("夾零寬字元的口述文字送到 ApiClient 時已被清洗（原文不外流）", async () => {
    const seenRequests: unknown[] = [];
    const fakeApi: ApiPort = {
      async *streamMessage(request: unknown) {
        seenRequests.push(request);
        yield { kind: "text_delta", textDelta: "這個帳，主要是誰在記？" };
        yield {
          kind: "tool_call",
          toolCall: {
            name: "report_signals",
            input: {
              phase: "intent_clarify",
              intentCategory: "who_or_pain",
              axisMaturity: { problemAndAudience: 0.4, userFlow: 0.2, businessValue: 0.1 },
            },
          },
        };
        yield { kind: "done" };
      },
      getSessionUsage: () => ({ totalTokens: 0, estimatedUSD: 0, exceeded: false }),
    };

    const guide = {
      stageId: "intent_clarify",
      goal: "釐清這個帳的對象與痛點",
      notGoals: ["不要跳到解法"],
      referenceQuestions: ["這個帳主要是誰在記？"],
      hardRails: ["一輪只問一個問題"],
      fallback: "這個帳主要是誰在記？",
    };
    const deps: EngineDeps = {
      api: fakeApi,
      scene: {
        importMermaid: async () => [],
        applySkeleton: () => undefined,
        readScene: () => ({ nodes: [], edges: [], groups: [], meta: { elementCount: 0, truncated: false } }),
        diffScene: () => ({ addedNodes: [], removedNodeIds: [], textChanges: [], addedEdges: [], removedEdges: [] }),
      },
      dossier: {
        commitPlan: async () => ({ written: [] }),
        saveSession: async () => ({ written: [".design/session.json"] }),
      },
      assets: { rules: [], catalog: [], diagramGuide: async () => "" },
      guides: { loadGuide: async () => guide },
    };
    const initialState: SessionState = {
      phase: "intent_open",
      intentCategory: "unclear",
      axisMaturity: { problemAndAudience: 0, userFlow: 0, businessValue: 0 },
    };
    const engine = createEngine(deps);
    const runner: ChatTurnRunner = async function* (request) {
      const result = await engine.runTurn(initialState, {
        userText: request.userText,
        canvasChanged: request.canvasChanged,
      });
      if (result.reply) yield { kind: "reply_delta", replyDelta: result.reply };
      yield { kind: "done" };
    };

    const handle = createRef<ChatPanelHandle>();
    render(<ChatPanel ref={handle} runTurn={runner} />);

    // 語音放開：辨識稿（帶零寬字元的原稿）落入輸入框等待確認——VoiceInput 不清洗、忠實交付
    act(() => handle.current!.fillPendingText(RAW_VOICE_TEXT));
    const input = screen.getByRole("textbox") as HTMLTextAreaElement | HTMLInputElement;
    expect(input.value).toBe(RAW_VOICE_TEXT);

    // 使用者看一眼、按送出
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() => expect(seenRequests.length).toBeGreaterThan(0));

    // 到模型端的請求：零寬字元已被 sanitize 清掉、清洗後文字在
    const wire = JSON.stringify(seenRequests);
    expect(wire).not.toContain(ZERO_WIDTH);
    expect(wire).toContain(CLEAN_VOICE_TEXT);
  });
});
