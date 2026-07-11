// T-25 e2e：第 8 條——全域斷線橫幅兩級（離線常駐、恢復過渡後自動收起）。
import { test, expect } from "playwright/test";
import { openApp } from "./helpers";

test("e2e 第 8 條：斷線橫幅兩級（離線→恢復中→自動收起）", async ({ page, context }) => {
  await openApp(page);

  // 第一級：離線常駐橫幅
  await context.setOffline(true);
  await expect(page.getByText("現在沒網路：畫布照用、卷宗照存，聊天要等連上。")).toBeVisible();

  // 第二級：網路回來的短暫過渡，隨後自動收起
  await context.setOffline(false);
  await expect(page.getByText("網路回來了，聊天可以繼續了。")).toBeVisible();
  await expect(page.getByText("網路回來了，聊天可以繼續了。")).toBeHidden({ timeout: 15_000 });
});
