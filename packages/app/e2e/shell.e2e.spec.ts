// T-25 e2e：主殼相關——第 9（空狀態零請求）、18（重畫不疊影、人畫元素不動）、
// 23（頂欄圖名）、28（「？」小抄）條；第 5、22 條（佈景主題與慣用手）原記豁免，
// 2026-07-12 豁免收回後改為實測（docs/decisions/2026-07-12-revoke-theme-exemption.md）。
// 條目編號一律指 docs/design-2026-07-10/02-experience.md §7 的 28 條翻譯表。
import { test, expect } from "playwright/test";
import { openApp, waitForCanvas, chatSignals, drawSignals, journeyDraft } from "./helpers";

test("e2e 第 9 條：空狀態白話引導，且無任何外部連線成功（CSP 擋下第三方）", async ({ page }) => {
  // 不變式第 9 條的本意：空狀態下 app 不對外洩漏。實作上 Excalidraw v0.18 把內建字型的 URL
  // 寫死成公開 CDN（esm.sh）的絕對網址，EXCALIDRAW_ASSET_PATH 無法覆寫，故渲染時它會「嘗試」
  // 外連字型。這些嘗試一律由 index.html 的 CSP（font/connect-src 收斂）擋下、不會完成，字型
  // 退回系統字型（外觀差異，功能不受影響）。因此這裡斷言「沒有任何外部請求成功完成」——用
  // requestfinished（僅成功者觸發；被 CSP 擋下的走 requestfailed，不計入）。若未來出現真正的
  // 外連成功（真的洩漏），這條會抓到。零「嘗試」對 0.18 不可行，故改由 CSP 強制「零成功外連」。
  const externalCompleted: string[] = [];
  page.on("requestfinished", (req) => {
    const { hostname } = new URL(req.url());
    if (hostname !== "127.0.0.1" && hostname !== "localhost") externalCompleted.push(req.url());
  });

  await openApp(page);
  // 空狀態引導可見（畫布還沒有圖）
  await expect(page.getByText("畫布上還沒有圖")).toBeVisible();
  // 打開檔案櫃：零卷宗的空狀態
  await page.getByRole("button", { name: "檔案櫃" }).click();
  await expect(page.getByText("還沒有任何設計卷宗")).toBeVisible();
  // 等畫布掛載完（最重的資源載入路徑走完）再驗證零成功外連
  await waitForCanvas(page);
  expect(externalCompleted).toEqual([]);
});

test("e2e 第 18 條：重畫不疊影、人畫元素不動（真 Excalidraw 場景斷言）", async ({ page }) => {
  await openApp(page);
  await waitForCanvas(page);

  const digest = await page.evaluate(async () => {
    // applySkeleton 現在是可等待的（分批上畫，決策 2026-07-12 sceneport-async-batch-draw）：
    // 每次套用都等落定再進下一步，讀場景時才是收尾後的真相。
    const h = (window as unknown as {
      __jarvisTest: {
        applySkeleton(sk: unknown, mode: string): Promise<{ status: string }>;
        addHumanRects(labels: string[]): void;
        readScene(): { nodes: { semanticKey?: string; text?: string }[] };
      };
    }).__jarvisTest;
    const sk = [
      { semanticKey: "demo/甲", type: "rectangle", label: "甲" },
      { semanticKey: "demo/乙", type: "rectangle", label: "乙" },
    ];
    await h.applySkeleton(sk, "draft"); // AI 第一次上畫
    h.addHumanRects(["人畫的框"]); // 人在旁邊畫一個框
    await h.applySkeleton(sk, "replace"); // 同輪重畫（整批替換軌）
    await h.applySkeleton(sk, "replace"); // 再重畫一次——不疊影的關鍵斷言
    return h.readScene();
  });

  // 重畫兩次後，同語意鍵的 AI 元素各只有一份（不疊影）
  const keyCounts = new Map<string, number>();
  for (const node of digest.nodes) {
    if (node.semanticKey !== undefined) {
      keyCounts.set(node.semanticKey, (keyCounts.get(node.semanticKey) ?? 0) + 1);
    }
  }
  expect(keyCounts.get("demo/甲")).toBe(1);
  expect(keyCounts.get("demo/乙")).toBe(1);
  // 人畫元素存活未動
  expect(digest.nodes.some((n) => n.text === "人畫的框")).toBe(true);
});

test("e2e 第 23 條：對談產圖後，頂欄顯示圖名", async ({ page }) => {
  await openApp(page, [
    { signals: drawSignals(), reply: "好，我把旅程畫成一張圖。", draft: journeyDraft("使用者旅程圖") },
  ]);
  await waitForCanvas(page);

  await expect(page.getByTestId("topbar-diagram-name")).toHaveText("（還沒有圖）");
  const input = page.getByPlaceholder("說說你的想法…");
  await input.fill("使用者從記帳到看報表的過程");
  await input.press("Enter");

  await expect(page.getByText("好，我把旅程畫成一張圖。")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("topbar-diagram-name")).toHaveText("使用者旅程圖");
});

test("e2e 第 28 條：「？」小抄開合（Esc 與點外收起）", async ({ page }) => {
  await openApp(page);
  await waitForCanvas(page);

  const helpButton = page.getByRole("button", { name: "操作小抄" });
  await helpButton.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("筆");

  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await helpButton.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.mouse.click(520, 740); // 點浮層外（畫布區空白處——遮罩涵蓋畫布欄）
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("e2e 第 5 條：外觀切深色即時生效，重載後仍是深色", async ({ page }) => {
  await openApp(page);
  // 預設跟隨系統（Playwright 預設淺色環境）→ 淺色
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("button", { name: "設定" }).click();
  // exact：偏好區塊（section）的名字「語音、筆與外觀」也含「外觀」，光用子字串 label 會歧義。
  await page.getByLabel("外觀", { exact: true }).selectOption("dark");
  // 設定頁還開著就要生效（即時套用，不等關頁）
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // 重載：偏好存在 localStorage，深色主題還在
  await page.reload();
  await expect(page.getByTestId("app-shell")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("e2e 第 22 條：慣用手切左手——操作鈕鏡像到非握筆側", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("app-shell")).toHaveAttribute("data-handedness", "right");

  await page.getByRole("button", { name: "設定" }).click();
  await page.getByLabel("慣用手").selectOption("left");
  await page.getByRole("button", { name: "返回" }).click();

  // 殼標記翻面＋送出鍵列反轉（送出鍵移到非握筆側）；純版面、行為不變。
  await expect(page.getByTestId("app-shell")).toHaveAttribute("data-handedness", "left");
  const inputRowDirection = await page
    .getByTestId("chat-input-row")
    .evaluate((el) => getComputedStyle(el).flexDirection);
  expect(inputRowDirection).toBe("row-reverse");
  // 畫布「？」鈕換到左上角（左手握筆時，操作鈕從右上鏡像到左上）
  const helpLeft = await page
    .getByRole("button", { name: "操作小抄" })
    .evaluate((el) => getComputedStyle(el).left);
  expect(helpLeft).toBe("12px");
});
