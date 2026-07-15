// T-25 e2e：對話面板——第 15（IME 組字 Enter 不送出）、17（防重送與狀態藥丸）條。
import { test, expect } from "playwright/test";
import { openApp, chatSignals } from "./helpers";

test("e2e 第 15 條：中文組字中按 Enter 不送出，組字結束後才送", async ({ page }) => {
  await openApp(page, [{ signals: chatSignals(), reply: "收到，先聊聊你想解決什麼。" }]);
  const input = page.getByPlaceholder("說說你的想法…");
  await input.click();
  await input.fill("我想做記帳");

  // 模擬 IME 組字中：compositionstart 之後的 Enter 是選字，不得送出
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  await expect(page.getByTestId("chat-messages").getByText("我想做記帳")).toHaveCount(0); // 沒變成訊息泡泡
  await expect(input).toHaveValue(/我想做記帳/); // 字還在輸入框（合成 Enter 會多個換行，真 IME 不會）

  // 組字結束＋超過同鍵窗（40ms）後的 Enter 才是真送出
  await input.dispatchEvent("compositionend");
  await input.fill("我想做記帳");
  await page.waitForTimeout(120);
  await input.press("Enter");
  await expect(page.getByText("收到，先聊聊你想解決什麼。")).toBeVisible({ timeout: 30_000 });
});

test("e2e 第 17 條：AI 回合中鎖送出、連點不重送、狀態藥丸如實顯示", async ({ page }) => {
  await openApp(page, [
    { signals: chatSignals(), reply: "第一輪回覆。", delayMs: 4000 },
    { signals: chatSignals(), reply: "第二輪回覆。" },
  ]);
  const input = page.getByPlaceholder("說說你的想法…");
  await input.fill("第一句話");
  await input.press("Enter");

  // 回合中：進度膠囊可見（感知步的拍板句——五步進度，決策 2026-07-12
  // streaming-optimistic-display）、送出鍵鎖住
  await expect(page.getByText("正在讀你剛說的")).toBeVisible();
  const sendButton = page.getByRole("button", { name: "送出" });
  await expect(sendButton).toBeDisabled();

  // 連打 Enter 與連點送出鍵都不觸發第二輪
  await input.press("Enter");
  await sendButton.click({ force: true });

  await expect(page.getByText("第一輪回覆。")).toBeVisible({ timeout: 30_000 });
  // 只有一則使用者訊息（沒有重送）
  await expect(page.getByTestId("chat-messages").getByText("第一句話")).toHaveCount(1);
  // 第二輪腳本沒被消耗——再送一句才會用到
  await expect(page.getByText("第二輪回覆。")).toHaveCount(0);
});
