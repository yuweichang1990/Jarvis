// T-25 e2e 共用工具：開 app（帶測試縫）、等畫布就緒、種卷宗檔案。
// 測試縫的啟用條件見 src/app-shell/e2eSeam.ts 檔頭（?e2e=1＋注入腳本，缺一不啟用）。
import { expect, type Page } from "playwright/test";

/** 腳本注入的本場累計（絕對值覆寫，寫進真 ApiClient 帳本；見 e2eSeam.E2EUsageScript）。 */
export interface ScriptUsage {
  totalTokens?: number;
  estimatedUSD?: number;
  /** 模擬估價失敗（fail-closed：小燈亮紅、引擎超限攔停）。 */
  estimationFailed?: boolean;
}

/** 一輪腳本（形狀對齊 e2eSeam.E2ETurnScript）：keyMissing 輪可省略 signals／reply。 */
export interface ScriptTurn {
  signals?: Record<string, unknown>;
  reply?: string;
  draft?: Record<string, unknown>;
  delayMs?: number;
  /** 模擬缺金鑰：這一輪丟 KeyMissingError（缺金鑰引路的 e2e 入口）。 */
  keyMissing?: boolean;
  /** 這一輪對話呼叫收尾時，把本場累計覆寫成這些值（費用小燈三級變色的 e2e 驅動）。 */
  usageAfter?: ScriptUsage;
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

/** 寬版旅程草稿的步驟標籤（分批上畫 e2e 用；一步＝一個語意單位＝一批）。 */
export const WIDE_JOURNEY_STEPS = [
  "打開 App",
  "記一筆",
  "選分類",
  "拍發票",
  "確認金額",
  "存檔",
  "看週報",
  "看月報表",
] as const;

/** 8 個語意單位的旅程草稿：批次夠多（約 8 批 × 200ms），畫圖藥丸才停留得住、斷言不搶拍。 */
export function wideJourneyDraft(title = "使用者旅程圖"): Record<string, unknown> {
  return {
    format: "skeleton",
    title,
    approxNote: "journey 不在原生可轉五型內，skeleton 直出",
    elements: WIDE_JOURNEY_STEPS.map((label, index) => ({
      semanticKey: `journey/步驟${index + 1}`,
      type: "rectangle",
      label,
    })),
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

/** 開 app 並啟用測試縫；turns 是預錄的模型回應腳本（可為空——不聊天的測試也要縫來種檔案）。
 * options.usage＝開場靜態累計（建 port 時覆寫一次；例：一開場就超限的劇本）。 */
export async function openApp(
  page: Page,
  turns: ScriptTurn[] = [],
  options: { usage?: ScriptUsage } = {},
): Promise<void> {
  await page.addInitScript((script) => {
    (window as unknown as { __jarvisE2E: unknown }).__jarvisE2E = script;
  }, { turns, usage: options.usage });
  await page.goto("/?e2e=1");
  await expect(page.getByTestId("app-shell")).toBeVisible();
}

/** 送一句話（用輸入框＋Enter，與真使用者同路徑）。 */
export async function sendChat(page: Page, text: string): Promise<void> {
  const input = page.getByPlaceholder("說說你的想法…");
  await input.fill(text);
  await input.press("Enter");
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
