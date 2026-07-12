// @vitest-environment jsdom
// e2e 測試縫的啟用閘門（T-25 審查 M3）：這是全案關鍵安全邊界——
// 「?e2e=1 查詢參數」與「window.__jarvisE2E 注入腳本」兩個條件都成立才啟用，
// 其餘三種組合一律不啟用（一般使用者與正式環境永遠湊不齊兩者）。
// 末段另測費用橋（決策 2026-07-12 cost-chip-parameters）：腳本注入的 usage
// 絕對值覆寫進真帳本、getSessionUsage 委回真 ApiClient 那側。
import { afterEach, describe, expect, it } from "vitest";
import { createScriptedApiPort, e2eSeamActive, splitScriptedReply } from "../../src/app-shell/e2eSeam";
import { createUsageLedger } from "../../src/api-client";
import type { EngineStreamEvent, EngineStreamRequest } from "jarvis-core/src/engine";

function setSearch(search: string): void {
  window.history.replaceState(null, "", search === "" ? "/" : `/?${search}`);
}

function setScript(present: boolean): void {
  if (present) {
    (window as unknown as { __jarvisE2E?: unknown }).__jarvisE2E = { turns: [] };
  } else {
    delete (window as unknown as { __jarvisE2E?: unknown }).__jarvisE2E;
  }
}

afterEach(() => {
  setSearch("");
  setScript(false);
});

describe("e2eSeamActive：查詢參數與注入腳本都齊才啟用", () => {
  it("兩者皆備 → 啟用", () => {
    setSearch("e2e=1");
    setScript(true);
    expect(e2eSeamActive()).toBe(true);
  });

  it("只有查詢參數、沒有注入腳本 → 不啟用", () => {
    setSearch("e2e=1");
    setScript(false);
    expect(e2eSeamActive()).toBe(false);
  });

  it("只有注入腳本、沒有查詢參數 → 不啟用", () => {
    setSearch("");
    setScript(true);
    expect(e2eSeamActive()).toBe(false);
  });

  it("兩者皆無 → 不啟用（一般使用者的情況）", () => {
    setSearch("");
    setScript(false);
    expect(e2eSeamActive()).toBe(false);
  });

  it("查詢參數值不是 1（e2e=true）→ 不啟用", () => {
    setSearch("e2e=true");
    setScript(true);
    expect(e2eSeamActive()).toBe(false);
  });
});

/** 最小合法對話請求（腳本 port 只看 tools 名稱分流）。 */
function chatRequest(): EngineStreamRequest {
  return {
    tier: "flagship",
    system: [],
    messages: [{ role: "user", content: "hi" }],
    tools: [{ name: "report_signals", description: "", input_schema: {} }],
    maxTokens: 10,
  };
}

describe("腳本回覆切段（決策 2026-07-12 streaming-optimistic-display）", () => {
  it("splitScriptedReply：句讀切一刀、超長硬切，串回去恆等於原文", () => {
    expect(splitScriptedReply("收到，先聊聊你想解決什麼。")).toEqual([
      "收到，",
      "先聊聊你想解決什麼。",
    ]);
    // 連續句讀與結尾殘段都不掉字
    const tricky = "好。。這一段完全沒有任何句讀符號所以會被硬切開來測試極限";
    expect(splitScriptedReply(tricky).join("")).toBe(tricky);
    expect(splitScriptedReply(tricky).length).toBeGreaterThan(2);
    expect(splitScriptedReply("")).toEqual([]);
  });

  it("腳本 port 的對話呼叫逐段吐 text_delta（多於一段），串回等於腳本回覆", async () => {
    window.__jarvisE2E = {
      turns: [{ signals: { phase: "intent_open" }, reply: "收到，先聊聊你想解決什麼。" }],
    };
    const port = createScriptedApiPort();
    const events: EngineStreamEvent[] = [];
    for await (const event of port.streamMessage(chatRequest())) events.push(event);
    const deltas = events.filter((e) => e.kind === "text_delta").map((e) => e.textDelta ?? "");
    expect(deltas.length).toBeGreaterThan(1); // 真的多段（e2e 才能斷言增量渲染）
    expect(deltas.join("")).toBe("收到，先聊聊你想解決什麼。");
  });
});

describe("費用橋（決策 2026-07-12 cost-chip-parameters）：腳本 usage 注入真帳本", () => {
  afterEach(() => {
    delete (window as unknown as { __jarvisE2E?: unknown }).__jarvisE2E;
  });

  it("開場靜態 usage 建 port 時覆寫一次；輪腳本 usageAfter 在對話呼叫收尾生效", async () => {
    window.__jarvisE2E = {
      usage: { totalTokens: 100, estimatedUSD: 1.5 },
      turns: [
        {
          signals: { phase: "intent_open" },
          reply: "好",
          usageAfter: { estimatedUSD: 2.5, estimationFailed: false },
        },
      ],
    };
    const ledger = createUsageLedger();
    const port = createScriptedApiPort({
      ledger,
      getSessionUsage: () => ({
        totalTokens: ledger.tokens,
        estimatedUSD: ledger.usd,
        exceeded: ledger.estimationFailed || ledger.usd > 10,
        estimationFailed: ledger.estimationFailed,
      }),
    });

    // 建 port 當下：靜態累計已覆寫（絕對值，不是加總）
    expect(ledger.usd).toBe(1.5);
    expect(ledger.tokens).toBe(100);
    expect(port.getSessionUsage()).toEqual({
      totalTokens: 100,
      estimatedUSD: 1.5,
      exceeded: false,
      estimationFailed: false,
    });

    // 消耗一輪對話呼叫 → usageAfter 生效；沒給的欄位（totalTokens）不動
    for await (const event of port.streamMessage(chatRequest())) void event;
    expect(ledger.usd).toBe(2.5);
    expect(ledger.tokens).toBe(100);
    expect(port.getSessionUsage().estimatedUSD).toBe(2.5);
  });

  it("沒帶費用橋（既有單元測試用法）：回零用量、行為不變", async () => {
    window.__jarvisE2E = { turns: [{ signals: { phase: "intent_open" }, reply: "好" }] };
    const port = createScriptedApiPort();
    expect(port.getSessionUsage()).toEqual({ totalTokens: 0, estimatedUSD: 0, exceeded: false });
    for await (const event of port.streamMessage(chatRequest())) void event;
    expect(port.getSessionUsage()).toEqual({ totalTokens: 0, estimatedUSD: 0, exceeded: false });
  });

  it("estimationFailed 注入：fail-closed 旗標直達真帳本（exceeded 轉真）", () => {
    window.__jarvisE2E = { usage: { estimationFailed: true }, turns: [] };
    const ledger = createUsageLedger();
    const port = createScriptedApiPort({
      ledger,
      getSessionUsage: () => ({
        totalTokens: ledger.tokens,
        estimatedUSD: ledger.usd,
        exceeded: ledger.estimationFailed || ledger.usd > 10,
        estimationFailed: ledger.estimationFailed,
      }),
    });
    expect(ledger.estimationFailed).toBe(true);
    expect(port.getSessionUsage().exceeded).toBe(true);
    expect(port.getSessionUsage().estimationFailed).toBe(true);
  });
});
