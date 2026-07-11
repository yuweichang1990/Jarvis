// T-25 e2e：檔案櫃——第 12（自動更新）、13（被刪佔位）、14（切換競態）、
// 25（壞場景檔留舊景）、27（孤兒圖標示）條。
import { test, expect } from "playwright/test";
import { openApp, seedFile, removeFile, delayRead, validSceneJson } from "./helpers";

test("e2e 第 12 條：新卷宗不用手動重整，輪詢自動出現", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "檔案櫃" }).click();
  await expect(page.getByText("還沒有任何設計卷宗")).toBeVisible();

  await seedFile(page, "dossiers/demo/intent.md", "# 意圖\n\n記帳 App 的意圖敘事。");
  // 輪詢間隔 800ms，時限內自動長出來
  await expect(page.getByText("demo")).toBeVisible({ timeout: 5_000 });
});

test("e2e 第 13 條：正在看的檔被刪，明確佔位、不消失不壞版", async ({ page }) => {
  await openApp(page);
  await seedFile(page, "dossiers/demo/intent.md", "# 意圖\n\n這份等等會被刪。");
  await page.getByRole("button", { name: "檔案櫃" }).click();
  await page.getByRole("button", { name: "意圖 intent" }).click();
  await expect(page.getByText("這份等等會被刪。")).toBeVisible();

  await removeFile(page, "dossiers/demo/intent.md");
  await expect(page.getByText("這個檔案已經不在了")).toBeVisible({ timeout: 5_000 });
});

test("e2e 第 14 條：快速連點兩檔，慢回應不覆蓋，最後選擇者贏", async ({ page }) => {
  await openApp(page);
  await seedFile(page, "dossiers/demo/intent.md", "第一份（慢）");
  await seedFile(page, "dossiers/demo/README.md", "第二份（快）");
  await page.getByRole("button", { name: "檔案櫃" }).click();

  await delayRead(page, "dossiers/demo/intent.md", 800); // 讓第一份讀得慢
  await page.getByRole("button", { name: "意圖 intent" }).click();
  await page.getByRole("button", { name: "索引 README" }).click();

  await expect(page.getByText("第二份（快）")).toBeVisible();
  await page.waitForTimeout(1_000); // 慢的那份此時已回來，不得蓋掉
  await expect(page.getByText("第二份（快）")).toBeVisible();
  await expect(page.getByText("第一份（慢）")).toHaveCount(0);
});

test("e2e 第 25 條：壞場景檔被擋下、留舊景、白話提示", async ({ page }) => {
  await openApp(page);
  await seedFile(page, "dossiers/demo/intent.md", "# 意圖");
  await seedFile(
    page,
    "dossiers/demo/.design/diagrams.json",
    JSON.stringify({ "diagrams/00-bridge.scene.json": { catalogId: "bridge", name: "開場橋接圖", approxNote: null } }),
  );
  await seedFile(page, "dossiers/demo/diagrams/00-bridge.scene.json", '{"elements":"這不是陣列"}');
  await page.getByRole("button", { name: "檔案櫃" }).click();

  await page.getByText("開場橋接圖").click();
  await expect(page.getByText("這張圖的檔案壞了")).toBeVisible();
  // 留舊景：頂欄圖名沒被換掉
  await expect(page.getByTestId("topbar-diagram-name")).toHaveText("（還沒有圖）");
});

test("e2e 第 27 條：孤兒圖標示（登記無檔、有檔未登記）", async ({ page }) => {
  await openApp(page);
  await seedFile(page, "dossiers/demo/intent.md", "# 意圖");
  await seedFile(
    page,
    "dossiers/demo/.design/diagrams.json",
    JSON.stringify({ "diagrams/missing.scene.json": { catalogId: "er", name: "資料關聯圖", approxNote: null } }),
  );
  await seedFile(page, "dossiers/demo/diagrams/stray.scene.json", validSceneJson());
  await page.getByRole("button", { name: "檔案櫃" }).click();

  await expect(page.getByText("登記了但找不到場景檔")).toBeVisible();
  await expect(page.getByText("未登記的場景檔")).toBeVisible();
});
