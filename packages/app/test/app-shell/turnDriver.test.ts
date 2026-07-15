// turnDriver 錯誤白話咽喉測試（決策 2026-07-12 error-plain-language-layer、
// key-onboarding-auto-resume）：
//   a. 缺金鑰（KeyMissingError）→ errorCode "key_missing" ＋ 拍板的白話引路句；
//   b. 引擎白話錯（EngineTurnError，core 已依 errorKind 選好模板）→ 原樣通過，不重譯；
//   c. 其他未知例外 → 對話只給通用白話句，原文遮金鑰後進 log 通道，英文不進畫面。
// 順帶佐證：ApiClient 事件的 errorKind 一路流到 core 的 describeTurnError（b 案）。
import { describe, expect, it, vi } from "vitest";
import { describeTurnError, type EngineDeps } from "jarvis-core/src/engine";
import { KeyMissingError } from "../../src/api-client";
import { CHAT_COPY } from "../../src/ui/chatPanelTypes";
import type { ChatTurnEvent } from "../../src/ui/chatPanelTypes";
import { createTurnDriver, type TurnDriverOptions } from "../../src/app-shell/turnDriver";

// 假金鑰動態組字串（避開 arch 規則 c 的靜態金鑰字面量掃描——它掃 "sk-ant-" 開頭的字串字面量）。
const leakedKey = ["sk-ant", "SHOULDNOTLEAK99"].join("-");

/** 錯誤路徑走不到的樁一律丟錯（誰真的碰到就如實爆），走得到的給最小合法值。 */
function baseDeps(api: EngineDeps["api"]): Omit<TurnDriverOptions, "log"> {
  return {
    api,
    scene: {
      importMermaid: async () => [],
      applySkeleton: async () => ({ status: "completed" as const }),
      readScene: () => {
        throw new Error("readScene should not be called in these paths");
      },
      diffScene: () => {
        throw new Error("diffScene should not be called in these paths");
      },
    },
    assets: { rules: [], catalog: [], diagramGuide: async () => "" },
    guides: {
      loadGuide: async () => ({
        stageId: "intent_open",
        goal: "把想法聊開",
        notGoals: [],
        referenceQuestions: ["你想先解決誰的什麼問題？"],
        hardRails: [],
        fallback: "你想先解決誰的什麼問題？",
      }),
    },
    writerDeps: {
      fs: {
        writeFile: async () => ({ uri: "" }),
        rename: async () => undefined,
        mkdir: async () => undefined,
        deleteFile: async () => undefined,
      },
      sceneSource: {
        artifactsFor: async () => ({ scene: {}, svg: "<svg/>" }),
      },
      catalog: [],
    },
    dossiersRoot: "dossiers",
    dossierName: "test-session",
  };
}

const IDLE_USAGE = { totalTokens: 0, estimatedUSD: 0, exceeded: false };

async function collect(
  opts: TurnDriverOptions,
  userText = "我想做全家記帳",
): Promise<ChatTurnEvent[]> {
  const driver = createTurnDriver(opts);
  const events: ChatTurnEvent[] = [];
  for await (const event of driver.runner({ userText })) events.push(event);
  return events;
}

describe("turnDriver 錯誤白話咽喉", () => {
  it("缺金鑰（KeyMissingError）→ key_missing 錯誤碼＋拍板白話句，英文原文不進畫面", async () => {
    const api: EngineDeps["api"] = {
      streamMessage: () => {
        throw new KeyMissingError(); // 與真 ApiClient 同款：缺鑰匙丟例外、不吐事件
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const log = vi.fn();
    const events = await collect({ ...baseDeps(api), log });

    // 逐字串流之後（決策 2026-07-12 streaming-optimistic-display）：失敗前引擎已跨過
    // 清洗與感知兩步邊界，事件流先見兩個 step，錯誤翻譯行為不變。
    expect(events.map((e) => e.kind)).toEqual(["step", "step", "error"]);
    expect(events.slice(0, 2).map((e) => e.step)).toEqual(["sanitize", "perceive"]);
    expect(events[2]).toEqual({
      kind: "error",
      errorCode: "key_missing",
      errorMessage: CHAT_COPY.keyMissing,
    });
    // SDK 的英文原句（"API key is missing or not validated"）不得外洩到事件流
    // （拍板文案本身含「（API key）」註記，所以比對英文句身而非關鍵字）
    expect(events[2].errorMessage).not.toContain("missing or not validated");
  });

  it("EngineTurnError（core 依 errorKind 選好的白話模板）→ 原樣通過、不加 errorCode、不重譯", async () => {
    const api: EngineDeps["api"] = {
      // eslint-disable-next-line require-yield
      streamMessage: async function* () {
        // ApiClient 事件的 errorKind 一路流到 core：引擎會丟 describeTurnError("auth") 的模板
        yield { kind: "error" as const, errorMessage: "401 invalid x-api-key", errorKind: "auth" as const };
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const events = await collect(baseDeps(api) as TurnDriverOptions);

    // 同上：先兩個 step（sanitize、perceive），錯誤翻譯行為不變。
    expect(events.map((e) => e.kind)).toEqual(["step", "step", "error"]);
    expect(events[2].errorCode).toBeUndefined();
    expect(events[2].errorMessage).toBe(describeTurnError("auth")); // 模板原樣，不重譯
    expect(events[2].errorMessage).not.toContain("401"); // 英文原文不進對話
  });

  it("未知例外 → 對話只給通用白話句；原文遮金鑰後進 log，金鑰主體不外洩", async () => {
    const api: EngineDeps["api"] = {
      streamMessage: () => {
        throw new Error(`boom ${leakedKey}`); // 模擬上游漏遮罩的未知例外
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const log = vi.fn();
    const events = await collect({ ...baseDeps(api), log });

    // 同上：先兩個 step（sanitize、perceive），錯誤翻譯行為不變。
    expect(events.map((e) => e.kind)).toEqual(["step", "step", "error"]);
    expect(events[2]).toEqual({ kind: "error", errorMessage: CHAT_COPY.turnError });
    // 原文進日誌（遮罩後）：事件名 turn_error，detail 不含金鑰主體
    const turnErrorLogs = log.mock.calls.filter(([event]) => event === "turn_error");
    expect(turnErrorLogs).toHaveLength(1);
    expect(turnErrorLogs[0][1]).toContain("boom");
    expect(turnErrorLogs[0][1]).toContain("[redacted-key]");
    expect(turnErrorLogs[0][1]).not.toContain("SHOULDNOTLEAK99");
    // 畫面事件不含原文
    expect(JSON.stringify(events)).not.toContain("boom");
  });
});
