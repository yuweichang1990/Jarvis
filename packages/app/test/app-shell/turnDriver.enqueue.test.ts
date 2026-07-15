// D8 續畫與引擎輪的互斥（查證 A2）：turnDriver.enqueue 的序列化語意。
//
// 白話：引擎輪與「讓它畫完」的續畫共用同一條畫布呈現通道（AppShell 的 presentDrawing）。
// 兩邊若同時開跑，後到的會把先到那邊的回報把手（resolver）蓋掉，先到的 promise 就
// 永遠等不到結果（懸掛）、畫布上還可能留半張圖。修法是把續畫掛上既有的「輪次串鏈」
// （turnChain）：引擎輪與續畫在同一條鏈上排隊，永遠一次只有一邊在動畫布。
// 本檔測的就是這條鏈的三個性質：
//   1. 引擎輪進行中 enqueue 的工作，要等那一輪 settle 才起跑；
//   2. enqueue 的工作進行中，下一輪引擎要等它落定才發第一個模型呼叫；
//   3. 工作拋錯時錯誤交還呼叫端、串鏈不中毒（下一輪照常跑）。
import { describe, expect, it } from "vitest";
import type { EngineDeps } from "jarvis-core/src/engine";
import { KeyMissingError } from "../../src/api-client";
import { createTurnDriver, type TurnDriverOptions } from "../../src/app-shell/turnDriver";

const IDLE_USAGE = { totalTokens: 0, estimatedUSD: 0, exceeded: false };

/** 走不到的樁一律丟錯（誰真的碰到就如實爆）；這些測試的輪都死在 streamMessage。 */
function baseDeps(api: EngineDeps["api"]): TurnDriverOptions {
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

/** 把 runner 的事件流耗盡（回合要被消費才會真的跑）。 */
async function drain(runner: ReturnType<typeof createTurnDriver>["runner"], text: string): Promise<void> {
  for await (const _event of runner({ userText: text })) {
    // 只求耗盡，不驗事件內容（錯誤翻譯已有 turnDriver.test.ts 把關）
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("turnDriver.enqueue：續畫與引擎輪同鏈序列化（D8 查證 A2）", () => {
  it("引擎輪進行中 enqueue 的工作：要等那一輪 settle 才起跑", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const api: EngineDeps["api"] = {
      // eslint-disable-next-line require-yield
      streamMessage: async function* () {
        order.push("turn-start");
        await gate; // 這一輪卡住不放，模擬「引擎輪進行中」
        order.push("turn-end");
        throw new KeyMissingError(); // 之後就地收手（鏈照樣 settle）
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const consumed = drain(driver.runner, "第一輪");
    await sleep(10); // 讓回合真的跑進 streamMessage

    const task = driver.enqueue(async () => {
      order.push("task");
      return 42;
    });
    await sleep(20);
    expect(order).toEqual(["turn-start"]); // 輪還卡著：工作不可先跑

    release();
    await expect(task).resolves.toBe(42);
    await consumed;
    expect(order).toEqual(["turn-start", "turn-end", "task"]); // 輪先結束，工作才跑
  });

  it("enqueue 的工作進行中：下一輪引擎要等它落定才發第一個模型呼叫", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const api: EngineDeps["api"] = {
      streamMessage: () => {
        order.push("api-call");
        throw new KeyMissingError();
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    const task = driver.enqueue(async () => {
      await gate; // 工作卡住不放，模擬「續畫進行中」
      order.push("task-done");
    });
    const consumed = drain(driver.runner, "工作進行中送出的一句");
    await sleep(20);
    expect(order).toEqual([]); // 引擎一個模型呼叫都還沒發

    release();
    await task;
    await consumed;
    expect(order).toEqual(["task-done", "api-call"]); // 工作先落定，下一輪才起跑
  });

  it("工作拋錯：錯誤交還呼叫端、串鏈不中毒——下一輪照常跑", async () => {
    let apiCalls = 0;
    const api: EngineDeps["api"] = {
      streamMessage: () => {
        apiCalls += 1;
        throw new KeyMissingError();
      },
      getSessionUsage: () => IDLE_USAGE,
    };
    const driver = createTurnDriver(baseDeps(api));
    await expect(driver.enqueue(async () => {
      throw new Error("resume boom");
    })).rejects.toThrow("resume boom");

    await drain(driver.runner, "拋錯之後的一句");
    expect(apiCalls).toBe(1); // 鏈沒被拋錯卡死，下一輪照常發呼叫
  });
});
