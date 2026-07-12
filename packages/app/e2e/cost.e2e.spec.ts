// e2e：費用小燈三級變色與超限晶片（決策 2026-07-12 cost-chip-parameters；spec/08 §8.6）。
// 白話：頂欄小燈平常安靜亮暖綠，花費達上限八成轉黃、到頂亮紅；超限的那一輪引擎
// 攔停（不發模型呼叫），對話長出「再花約 5 美元繼續」晶片——按下去真的調高上限、
// 原句自動續送一次。機器合約原文（soft_limit_exceeded）永不給人看。
// 腳本注入的累計寫進「真 ApiClient 帳本」（e2eSeam 費用橋），超限判定走正式那條路。
import { test, expect } from "playwright/test";
import { openApp, sendChat, chatSignals } from "./helpers";

test("費用小燈：常駐可見，隨本場累計三級變色（ok → warn）", async ({ page }) => {
  await openApp(page, [
    { signals: chatSignals(), reply: "先聊聊你想解決什麼。", usageAfter: { totalTokens: 1200, estimatedUSD: 1.23 } },
    { signals: chatSignals(), reply: "再多說一點細節。", usageAfter: { estimatedUSD: 8.5 } },
  ]);
  const lamp = page.getByTestId("cost-lamp");
  // 開場：$0.00、暖綠安靜
  await expect(lamp).toBeVisible();
  await expect(lamp).toHaveAttribute("data-tier", "ok");

  // 第一輪收尾：累計 $1.23（低於上限 10 美元的八成）→ 仍是 ok
  await sendChat(page, "我想做記帳");
  await expect(page.getByText("先聊聊你想解決什麼。")).toBeVisible({ timeout: 30_000 });
  await expect(lamp).toHaveAttribute("data-tier", "ok");
  await expect(lamp).toContainText("$1.23");

  // 第二輪收尾：累計 $8.50（達上限八成）→ 轉黃
  await sendChat(page, "使用者主要是小家庭");
  await expect(page.getByText("再多說一點細節。")).toBeVisible({ timeout: 30_000 });
  await expect(lamp).toHaveAttribute("data-tier", "warn");
});

test("超限攔停：晶片現身、機器原文不外洩；按下調高上限並原句續送一次", async ({ page }) => {
  // 開場靜態注入 $12（超過預設上限 $10）：第一句話就會被引擎攔停
  await openApp(page, [{ signals: chatSignals(), reply: "好，我們接著聊。" }], {
    usage: { estimatedUSD: 12 },
  });
  const lamp = page.getByTestId("cost-lamp");
  await expect(lamp).toHaveAttribute("data-tier", "over");

  await sendChat(page, "想再加一個分帳功能");
  // 引擎的白話詢問句＋行動晶片（拍板文案）；這一輪不發任何模型呼叫
  await expect(page.getByText(/到了單場提醒上限。要繼續嗎？/)).toBeVisible({ timeout: 30_000 });
  const chip = page.getByTestId("chat-action-chip");
  await expect(chip).toBeVisible();
  await expect(chip).toHaveText("再花約 5 美元繼續");
  // 機器合約原文絕不上畫面（那行是給 turnDriver 看的，不是給人看的）
  await expect(page.getByText(/soft_limit_exceeded/)).toHaveCount(0);

  // 按晶片＝使用者明確點頭：上限 10 → 15，被擋的原句自動續送（消耗第一輪腳本）
  await chip.click();
  await expect(page.getByText("好，我們接著聊。")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("chat-messages").getByText("想再加一個分帳功能")).toHaveCount(2);
  // $12／新上限 $15 ＝ 八成：小燈退紅轉黃（不再 over）
  await expect(lamp).toHaveAttribute("data-tier", "warn");
});
