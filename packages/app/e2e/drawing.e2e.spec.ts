// e2e：分批上畫（決策 2026-07-12 sceneport-async-batch-draw）。
// 白話：AI 的圖不再瞬間全部冒出來——底座一次到位、新元素一批批登場，左上角浮
// 「jarvis 畫圖中… 停」藥丸；畫完藥丸自動收起。系統偏好減少動態（reduced motion）
// 時整張同步一次到位，完全不排拍子。
import { test, expect, type Page } from "playwright/test";
import { openApp, waitForCanvas, sendChat, drawSignals, wideJourneyDraft, WIDE_JOURNEY_STEPS } from "./helpers";

/** 讀畫布摘要的節點數（綁定文字併入容器，一個語意單位＝一個節點）。 */
async function sceneNodeCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const h = (window as unknown as { __jarvisTest: { readScene(): { nodes: unknown[] } } }).__jarvisTest;
    return h.readScene().nodes.length;
  });
}

test("分批上畫：畫圖藥丸浮現後自動收起，全部語意單位到齊", async ({ page }) => {
  await openApp(page, [
    { signals: drawSignals(), reply: "好，我把整段旅程畫出來。", draft: wideJourneyDraft() },
  ]);
  await waitForCanvas(page);
  await sendChat(page, "使用者從記帳到看報表的完整過程");

  // 分批期間：藥丸與「停」鈕浮現（8 批 × 約 200ms，停留約 1.4 秒，輪詢斷言抓得住）
  const pill = page.getByText("jarvis 畫圖中…");
  await expect(pill).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "停止畫圖" })).toBeVisible();

  // 畫完：藥丸自動收起；分批的累積結果與一次到位相等（鐵律）——全部單位都在場
  await expect(pill).toBeHidden({ timeout: 30_000 });
  expect(await sceneNodeCount(page)).toBe(WIDE_JOURNEY_STEPS.length);
  await expect(page.getByText("好，我把整段旅程畫出來。")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("topbar-diagram-name")).toHaveText("使用者旅程圖");
});

test("減少動態：整張一次到位——第一次觀察到元素時已全部在場", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page, [
    { signals: drawSignals(), reply: "畫好了，你看看。", draft: wideJourneyDraft() },
  ]);
  await waitForCanvas(page);
  await sendChat(page, "使用者從記帳到看報表的完整過程");

  // 同步一次畫完沒有中間態：輪詢只可能看到 0 個或全部——第一次看到任何節點時，
  // 數量就必須是全部（若有分批，rAF 輪詢幾乎必然撞見中間批次）。
  const firstObserved = await page.waitForFunction(
    () => {
      const h = (window as unknown as { __jarvisTest?: { readScene?(): { nodes: unknown[] } } }).__jarvisTest;
      if (h?.readScene === undefined) return null;
      try {
        const count = h.readScene().nodes.length;
        return count > 0 ? count : null;
      } catch {
        return null;
      }
    },
    undefined,
    { timeout: 30_000 },
  );
  expect(await firstObserved.jsonValue()).toBe(WIDE_JOURNEY_STEPS.length);
  await expect(page.getByText("畫好了，你看看。")).toBeVisible({ timeout: 30_000 });
});
