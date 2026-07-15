// e2e：缺金鑰溫柔引路（決策 2026-07-12 key-onboarding-auto-resume）。
// 白話：還沒放金鑰就先說話——那句話被留著、對話裡長出白話通知與「去設定頁放金鑰」
// 引路鈕；設定是浮層（聊天紀錄不消失），驗鑰通過的那一刻設定收起、原句自動續送恰好一次。
//
// 驗鑰探測（測試連線）走真 KeyVault →真 ApiClient →真 SDK 的路，只在網路層用
// Playwright route 把 api.anthropic.com 攔下來餵預錄的 SSE 回應（verdict ok）——
// 零真網路、零真金鑰花費；CSP 的 connect-src 本就放行這個網域，攔截不改變 app 行為。
import { test, expect, type Page } from "playwright/test";
import { openApp, sendChat, chatSignals } from "./helpers";

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "*",
};

/** 驗鑰探測的最小 SSE 回應：SDK 正常收完（message_start → … → message_stop）＝verdict ok。 */
function probeSseBody(): string {
  const events: Array<Record<string, unknown>> = [
    {
      type: "message_start",
      message: {
        id: "msg_e2e_probe",
        type: "message",
        role: "assistant",
        content: [],
        model: "claude-e2e-probe",
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "嗨" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ];
  return events.map((data) => `event: ${data.type as string}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

/** 把 api.anthropic.com 攔成預錄探測回應（含 CORS 預檢）；回傳「收到幾次 POST」的計數器。 */
async function mockProbeEndpoint(page: Page): Promise<{ count(): number }> {
  let posts = 0;
  await page.route("https://api.anthropic.com/**", async (route) => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: CORS_HEADERS });
      return;
    }
    posts += 1;
    await route.fulfill({
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      },
      body: probeSseBody(),
    });
  });
  return { count: () => posts };
}

test("缺金鑰引路：白話通知＋引路鈕→設定浮層（聊天仍在）→驗鑰通過自動續送恰好一次", async ({ page }) => {
  const probe = await mockProbeEndpoint(page);
  await openApp(page, [
    { keyMissing: true }, // 第一輪：模擬「還沒有可用金鑰」（丟 KeyMissingError 的真路徑）
    { signals: chatSignals(), reply: "金鑰放好了，我們接著聊記帳的事。" },
  ]);
  await sendChat(page, "我想做記帳 App");

  // 白話通知（拍板文案）＋引路鈕長在對話裡
  await expect(
    page.getByText("你的話我留著了。不過還沒有金鑰（API key），我還不能開始想——先去設定頁放一把，回來我就接著聊。"),
  ).toBeVisible({ timeout: 30_000 });
  const guideButton = page.getByRole("button", { name: "去設定頁放金鑰" });
  await expect(guideButton).toBeVisible();

  // 引路鈕開設定浮層；聊天面板保持掛載，那句話還在
  await guideButton.click();
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await expect(page.getByTestId("chat-messages").getByText("我想做記帳 App")).toBeVisible();

  // 貼金鑰、測試連線（探測打到被攔下的端點，verdict ok →存好→通知組裝層）。
  // 用 textbox 角色鎖定輸入框：金鑰區塊（section）的名字也含「Anthropic 金鑰」，光用 label 會歧義。
  // 金鑰動態組字串，避開 arch 規則 c 的 sk-ant- 靜態字面量掃描（與單元測試同慣例）。
  await page.getByRole("textbox", { name: "Anthropic 金鑰" }).fill(["sk-ant", "e2e-scripted-key"].join("-"));
  await page.getByRole("button", { name: "測試連線" }).click();

  // 驗鑰通過：設定自動收起、被留著的原句自動續送恰好一次（消耗第二輪腳本）
  await expect(page.getByTestId("settings-view")).toBeHidden({ timeout: 30_000 });
  await expect(page.getByText("金鑰放好了，我們接著聊記帳的事。")).toBeVisible({ timeout: 30_000 });
  // 原句出現兩次＝第一次被擋的那則＋自動續送的那則（恰好一次，不連環重試）
  await expect(page.getByTestId("chat-messages").getByText("我想做記帳 App")).toHaveCount(2);
  // 探測真的打了恰好一次（走真 vault→ApiClient 的路，只是網路被攔）
  expect(probe.count()).toBe(1);
});
