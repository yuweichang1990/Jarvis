// @vitest-environment jsdom
//
// T-21 整合測試：假 ApiClient 餵事件、真 T-15 引擎（createEngine）、ChatPanel 渲染輪出結果。
// 驗收：串流顯示接引擎跑通一輪（FR-1、FR-18）——使用者送出後，引擎產出的回覆出現在面板。
//
// 本輪三軸皆低於 0.7（只續問不產圖），所以 scene/dossier 只需最小假件，不觸發路由與上畫。
import { afterEach, describe, it, expect } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createEngine } from "jarvis-core";
import type { ApiPort, EngineDeps, SessionState } from "jarvis-core";
import { ChatPanel } from "../../src/ui/ChatPanel";
import type { ChatTurnRunner } from "../../src/ui/chatPanelTypes";

afterEach(cleanup);

// 假 ApiClient：先吐一段回覆文字，再吐 report_signals（三軸皆低於 0.7），最後 done。
const fakeApi: ApiPort = {
  async *streamMessage() {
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
  notGoals: ["不要跳到解法或功能清單"],
  referenceQuestions: ["這個帳主要是誰在記？"],
  hardRails: ["一輪只問一個問題"],
  fallback: "這個帳主要是誰在記？",
};

function makeDeps(): EngineDeps {
  return {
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
}

const initialState: SessionState = {
  phase: "intent_open",
  intentCategory: "unclear",
  axisMaturity: { problemAndAudience: 0, userFlow: 0, businessValue: 0 },
};

// 最小 app 組裝層：把真引擎的 runTurn 包成 ChatPanel 要的事件流（單輪，state 就地推進）。
function engineRunner(): ChatTurnRunner {
  const engine = createEngine(makeDeps());
  let state = initialState;
  return async function* (request) {
    const result = await engine.runTurn(state, {
      userText: request.userText,
      canvasChanged: request.canvasChanged,
    });
    state = {
      ...state,
      phase: result.signal.phase,
      intentCategory: result.signal.intentCategory,
      axisMaturity: result.signal.axisMaturity,
    };
    if (result.reply) yield { kind: "reply_delta", replyDelta: result.reply };
    if (result.warnings?.length) yield { kind: "warning", warnings: result.warnings };
    yield { kind: "done" };
  };
}

describe("ChatPanel × 真引擎整合（假 ApiClient、真引擎、渲染輪出結果）", () => {
  it("串流顯示接 T-15 引擎跑通一輪：送出後引擎產出的回覆出現在面板", async () => {
    render(<ChatPanel runTurn={engineRunner()} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "我想做一個全家記帳 App" } });
    fireEvent.click(screen.getByRole("button", { name: "送出" }));

    // 使用者訊息立即出現
    expect(screen.getByText("我想做一個全家記帳 App")).toBeTruthy();

    // 引擎定稿回覆出現在面板
    await waitFor(() =>
      expect(screen.getByTestId("chat-messages").textContent ?? "").toContain("主要是誰在記"),
    );
    // 回合結束，藥丸收起
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
