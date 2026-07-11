// T-25 e2e 共用工具：開 app（帶測試縫）、等畫布就緒、種卷宗檔案。
// 測試縫的啟用條件見 src/app-shell/e2eSeam.ts 檔頭（?e2e=1＋注入腳本，缺一不啟用）。
import { expect, type Page } from "playwright/test";

export interface ScriptTurn {
  signals: Record<string, unknown>;
  reply: string;
  draft?: Record<string, unknown>;
  delayMs?: number;
}

/** 三軸未達標的閒聊訊號（不產圖）。 */
export function chatSignals(): Record<string, unknown> {
  return {
    phase: "intent_open",
    intentCategory: "who_or_pain",
    axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
  };
}

/** 三軸達標＋路由到 journey 的訊號（intent_clarify × user_flow → journey）。 */
export function drawSignals(): Record<string, unknown> {
  return {
    phase: "intent_clarify",
    intentCategory: "user_flow",
    axisMaturity: { problemAndAudience: 0.8, userFlow: 0.8, businessValue: 0.75 },
  };
}

/** journey 是近似圖：skeleton 直出草稿（帶 approxNote，schema 必填）。 */
export function journeyDraft(title = "使用者旅程圖"): Record<string, unknown> {
  return {
    format: "skeleton",
    title,
    approxNote: "journey 不在原生可轉五型內，skeleton 直出",
    elements: [
      { semanticKey: "journey/開始", type: "rectangle", label: "開始記帳" },
      { semanticKey: "journey/結束", type: "rectangle", label: "看到月報表" },
    ],
  };
}

/** 開 app 並啟用測試縫；turns 是預錄的模型回應腳本（可為空——不聊天的測試也要縫來種檔案）。 */
export async function openApp(page: Page, turns: ScriptTurn[] = []): Promise<void> {
  await page.addInitScript((script) => {
    (window as unknown as { __jarvisE2E: unknown }).__jarvisE2E = script;
  }, { turns });
  await page.goto("/?e2e=1");
  await expect(page.getByTestId("app-shell")).toBeVisible();
}

/** 等 Excalidraw 掛載完成、SceneBridge 綁定就緒（readScene 不再丟 NotBound）。 */
export async function waitForCanvas(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const hooks = (window as unknown as { __jarvisTest?: { readScene?: () => unknown } }).__jarvisTest;
      if (hooks?.readScene === undefined) return false;
      try {
        hooks.readScene();
        return true;
      } catch {
        return false;
      }
    },
    undefined,
    { timeout: 60_000 },
  );
}

export async function seedFile(page: Page, path: string, data: string): Promise<void> {
  await page.evaluate(
    ({ p, d }) => {
      (window as unknown as { __jarvisTest: { fsSeed(a: string, b: string): void } }).__jarvisTest.fsSeed(p, d);
    },
    { p: path, d: data },
  );
}

export async function removeFile(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    (window as unknown as { __jarvisTest: { fsRemove(a: string): void } }).__jarvisTest.fsRemove(p);
  }, path);
}

export async function delayRead(page: Page, path: string, ms: number): Promise<void> {
  await page.evaluate(
    ({ p, m }) => {
      (window as unknown as { __jarvisTest: { fsDelay(a: string, b: number): void } }).__jarvisTest.fsDelay(p, m);
    },
    { p: path, m: ms },
  );
}

/** 合法的最小場景 JSON（結構驗證會過：elements 全是物件）。 */
export function validSceneJson(): string {
  return JSON.stringify({
    elements: [
      { id: "e1", type: "rectangle", x: 10, y: 10, width: 80, height: 40, isDeleted: false },
    ],
    appState: {},
  });
}
