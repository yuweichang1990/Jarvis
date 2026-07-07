// 檢視器修繕回歸測試（2026-07-07 探索測試後的修正批次）。
//
// 白話導讀：
//   這批測試對應一輪「五個探索員」實測找到並修掉的問題，每一條都描述
//   「修好之後應該成立的行為」。與 viewer.spec.js 共用同一份 fixture 卷宗
//   與伺服器（見 playwright.config.js 的 webServer），兩條路徑（開發／佈署）
//   都會跑。
//
//   ⑫ 圖清單活起來    → 新圖落地、manifest 改名，開著檢視器就會自己出現／更新。
//   ⑬ 選中的圖被刪    → 有白話提示、自動換到還在的圖，不再靜默掛鬼影。
//   ⑭ 慢回應不蓋新選擇 → 舊圖的慢回應到手時使用者已切別張 → 作廢，不會「畫面 A、選中 B」。
//   ⑮ IME 組字保護    → 組字中按 Enter（isComposing）不送出；選完字再按才送。
//   ⑯ pointercancel    → 筆畫中斷後輪詢照常活著（外部改動仍會自動更新）。
//   ⑰ 整理鈕上鎖      → 飛行中連按不重送；鈕面顯示「整理中…」。
//   ⑱ 重複邊不疊加    → 對已存在的邊再畫一次連線 → 檔案裡那條邊仍只有一條。
//   ⑲ Ctrl+Y 重做     → 復原掉的筆畫可以找回來，手勢一起回來。
//   ⑳ 輸入框不出界    → 靠視窗右緣／下緣點擊，輸入框整個留在可視範圍內。
//   ㉑ 沒對到的字不丟  → 提示後字還在輸入框裡；Esc 才放棄。
//   ㉒ 主題下拉顯示現況 → 套了沉穩後下拉顯示「沉穩」；換到沒主題的圖顯示占位。
//   ㉓ 目前圖名指示    → 頂欄與分頁標題寫著現在這張圖；清單以檔名小字區分同名圖。
//   ㉔ 縮放墨水跟著走  → 視窗縮窄後筆畫跟著節點移動；畫布不留幽靈捲動區。
//   ㉕ 壞語法不轟炸    → 外部寫入壞語法：畫面留舊圖、提醒一次、不累積錯誤圖殘骸。
//   ㉖ 重啟指令是真的  → 斷線橫幅裡的指令含實際卷宗路徑，不再是寫死的占位。
//   ㉗ 孤兒圖講清楚    → 未登記的圖在清單標「唯讀」；按整理快速失敗、訊息白話。
//   ㉘ 手勢說明面板    → 按「？」出現速查表，Esc 收起。

const fs = require("fs");
const path = require("path");
const { test, expect } = require("playwright/test");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DOSSIER = path.join(
  REPO_ROOT,
  process.env.JARVIS_E2E_DOSSIER || path.join("out", "e2e-dossier")
);
const FIXTURE = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixture-update.json"), "utf-8")
);
const ARCH_FILE = "diagrams/00-arch.mmd";
const PAIR_FILE = "diagrams/01-pair.mmd";
const MANIFEST = path.join(DOSSIER, ".design", "diagrams.json");

function pristineOf(file) {
  const d = FIXTURE.diagrams.find((x) => x.file === file);
  if (!d) throw new Error(`fixture 沒有 ${file}`);
  return d.mermaid;
}

// ── 與 viewer.spec.js 同款的幾何／手勢輔助 ──────────────────────────────────
async function readGeom(page) {
  return page.evaluate(() => {
    const svg = document.querySelector("#diagram svg");
    const reg = window.Geometry.buildRegistry(svg, { left: 0, top: 0 });
    const nodes = {};
    reg.nodes.forEach((n) => {
      nodes[n.id] = {
        x: n.rect.x, y: n.rect.y, w: n.rect.w, h: n.rect.h,
        cx: n.rect.x + n.rect.w / 2, cy: n.rect.y + n.rect.h / 2,
      };
    });
    return { nodes };
  });
}

async function waitForNode(page, id) {
  await page.waitForFunction(
    (id) => {
      const svg = document.querySelector("#diagram svg");
      if (!svg || !window.Geometry) return false;
      const reg = window.Geometry.buildRegistry(svg, { left: 0, top: 0 });
      return reg.nodes.some((n) => n.id === id);
    },
    id,
    { timeout: 30_000 }
  );
}

async function waitForEdge(page, from, to, present) {
  await page.waitForFunction(
    ({ from, to, present }) => {
      const svg = document.querySelector("#diagram svg");
      if (!svg || !window.Geometry) return false;
      const reg = window.Geometry.buildRegistry(svg, { left: 0, top: 0 });
      if (!reg.edges.length) return false;
      const has = reg.edges.some((e) => e.from === from && e.to === to);
      return present ? has : !has;
    },
    { from, to, present },
    { timeout: 60_000 }
  );
}

async function strokeThrough(page, points) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (let i = 1; i < points.length; i++) {
    await page.mouse.move(points[i].x, points[i].y, { steps: 6 });
  }
  await page.mouse.up();
}

async function captureFormatPayload(page, action) {
  const [req] = await Promise.all([
    page.waitForRequest(
      (r) => r.url().includes("/api/format") && r.method() === "POST"
    ),
    action(),
  ]);
  return JSON.parse(req.postData());
}

async function fetchMmd(page, file) {
  return page.evaluate(async (f) => {
    const res = await fetch("/api/diagram?file=" + encodeURIComponent(f));
    const data = await res.json();
    return data.content;
  }, file);
}

const CALM_FILL = "rgb(219, 228, 238)"; // 「沉穩」主題的節點主色 #dbe4ee

async function waitForNodeFill(page, rgb) {
  await page.waitForFunction(
    (want) => {
      const shape = document.querySelector(
        "#diagram svg g.node rect, #diagram svg g.node path"
      );
      return !!shape && getComputedStyle(shape).fill === want;
    },
    rgb,
    { timeout: 60_000 }
  );
}

// ── 每條測試前：兩張圖還原出廠、載入頁面、等第一張圖畫好 ────────────────────
test.beforeEach(async ({ page }) => {
  for (const d of FIXTURE.diagrams) {
    fs.writeFileSync(path.join(DOSSIER, d.file), d.mermaid, "utf-8");
  }
  await page.goto("/");
  await page.waitForSelector("#diagram svg g.node", { timeout: 30_000 });
  await waitForNode(page, "App");
  await page.waitForTimeout(300);
});

// ── ⑫ 圖清單活起來：新圖自動出現、manifest 改名自動反映 ────────────────────
test("⑫ 新 .mmd 落地與 manifest 改名 → 圖清單與頂欄在幾秒內自動更新（免 F5）", async ({
  page,
}) => {
  const newFile = path.join(DOSSIER, "diagrams", "02-new.mmd");
  const manifestBackup = fs.readFileSync(MANIFEST, "utf-8");
  try {
    // (a) 新圖落地（未登記 manifest）→ 清單自動多一項、標成唯讀
    fs.writeFileSync(newFile, 'flowchart TD\n    N1["新一"]\n    N2["新二"]\n', "utf-8");
    await expect(page.locator(".gallery-item")).toHaveCount(3, { timeout: 10_000 });
    const newItem = page.locator('.gallery-item[data-file="diagrams/02-new.mmd"]');
    await expect(newItem).toBeVisible();
    await expect(newItem).toContainText("未登記");

    // (b) manifest 幫 00-arch 改名 → 清單項目與頂欄目前圖名都跟著換
    const manifest = JSON.parse(manifestBackup);
    manifest[ARCH_FILE].name = "改名測試";
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2), "utf-8");
    await expect(
      page.locator(`.gallery-item[data-file="${ARCH_FILE}"] .name`)
    ).toHaveText("改名測試", { timeout: 10_000 });
    await expect(page.locator("#current-diagram")).toContainText("改名測試");
    expect(await page.title()).toContain("改名測試");
  } finally {
    fs.writeFileSync(MANIFEST, manifestBackup, "utf-8");
    if (fs.existsSync(newFile)) fs.unlinkSync(newFile);
  }
  // 清乾淨後清單退回兩項（下一條測試的起點乾淨）
  await expect(page.locator(".gallery-item")).toHaveCount(2, { timeout: 10_000 });
});

// ── ⑬ 選中的圖被外部刪檔 → 白話提示、誠實佔位；檔案回來自動復原 ─────────────
// 注意：已登記（manifest 有列）的圖就算檔案沒了，清單聯集仍會列出它——
// 所以重點是「不再靜默」：提示一次、畫面講清楚、檔案回來自己好。
test("⑬ 選中的圖被刪檔 → toast 提示檔案不見了、畫面誠實佔位；放回檔案自動復原", async ({
  page,
}) => {
  await page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`).click();
  await waitForNode(page, "Alpha");
  fs.unlinkSync(path.join(DOSSIER, PAIR_FILE));
  await expect(page.locator("#toast")).toContainText("檔案不見了", {
    timeout: 10_000,
  });
  await expect(page.locator("#diagram .placeholder")).toContainText(
    "已被移除",
    { timeout: 5_000 }
  );
  // 只提醒一次：等 toast 消失後再等兩輪輪詢，不得重複轟炸
  await expect(page.locator("#toast")).toBeHidden({ timeout: 6_000 });
  await page.waitForTimeout(4_500);
  await expect(page.locator("#toast")).toBeHidden();
  // 檔案放回來 → 幾秒內自動重畫
  fs.writeFileSync(path.join(DOSSIER, PAIR_FILE), pristineOf(PAIR_FILE), "utf-8");
  await waitForNode(page, "Alpha");
});

// ── ⑭ 慢回應不蓋掉新選擇：畫面永遠等於清單反白的那張 ────────────────────────
test("⑭ 舊圖回應比較慢 → 到手時使用者已切別張 → 作廢，畫面與選中一致", async ({
  page,
}) => {
  // 讓 00-arch 的內容回應慢 800ms（模擬多執行緒伺服器的亂序完成）
  await page.route(
    (url) => url.pathname === "/api/diagram" && url.search.includes("00-arch"),
    async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    }
  );
  await page.locator(`.gallery-item[data-file="${ARCH_FILE}"]`).click();
  await page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`).click();
  await page.waitForTimeout(2_000); // 讓慢回應到手、也讓渲染完成
  await page.unroute((url) => url.pathname === "/api/diagram" && url.search.includes("00-arch"));
  await expect(
    page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`)
  ).toHaveClass(/active/);
  const svgText = await page.evaluate(
    () => document.querySelector("#diagram svg").textContent
  );
  expect(svgText).toContain("甲模組"); // 畫面是 01-pair 的內容
  expect(svgText).not.toContain("媒合服務"); // 不是被慢回應蓋回來的 00-arch
});

// ── ⑮ IME 組字保護：isComposing 的 Enter 不送出 ─────────────────────────────
test("⑮ 組字中按 Enter（isComposing）→ 不送出、輸入框留著；真正 Enter 才送", async ({
  page,
}) => {
  const g = await readGeom(page);
  const app = g.nodes["App"];
  // 點 App 框中央開輸入框
  await page.mouse.click(app.cx, app.cy);
  const input = page.locator("#text-input");
  await expect(input).toBeVisible();
  await input.fill("ㄕㄜ");
  // 模擬輸入法組字中的 Enter（isComposing=true）——不得送出
  await page.evaluate(() => {
    const el = document.getElementById("text-input");
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
      })
    );
  });
  await expect(input).toBeVisible(); // 還開著
  await expect(input).toHaveValue("ㄕㄜ"); // 字還在
  await expect(page.locator("#btn-format")).toHaveText("整理"); // 沒有手勢被建出來
  // 選完字（值換成完整詞）後真正按 Enter → 送出成寫字手勢
  await input.fill("設備");
  await input.press("Enter");
  await expect(input).toBeHidden();
  await expect(page.locator("#btn-format")).toHaveText("整理（1）");
});

// ── ⑯ pointercancel：筆畫中斷不卡輪詢 ───────────────────────────────────────
test("⑯ 筆畫中途 pointercancel → 輪詢照常活著，外部改動幾秒內自動上畫面", async ({
  page,
}) => {
  const g = await readGeom(page);
  const from = g.nodes["Notify"];
  // 畫到一半被系統打斷（之後不會有 pointerup）
  await page.mouse.move(from.cx, from.cy);
  await page.mouse.down();
  await page.mouse.move(from.cx + 60, from.cy + 30, { steps: 4 });
  await page.locator("#ink").dispatchEvent("pointercancel");
  await page.mouse.up().catch(() => {}); // 清理 Playwright 自己的滑鼠狀態
  // 外部改圖：輪詢若被卡住就永遠看不到「外部節點」
  const withExt = pristineOf(ARCH_FILE) + '    Ext["外部節點"]\n';
  fs.writeFileSync(path.join(DOSSIER, ARCH_FILE), withExt, "utf-8");
  await page.waitForFunction(
    () => {
      const svg = document.querySelector("#diagram svg");
      return !!svg && svg.textContent.includes("外部節點");
    },
    null,
    { timeout: 10_000 }
  );
});

// ── ⑰ 整理鈕上鎖：飛行中連按不重送 ─────────────────────────────────────────
test("⑰ 整理回應未到手時再按 → 不發第二個請求；鈕面顯示「整理中…」", async ({
  page,
}) => {
  const g = await readGeom(page);
  await strokeThrough(page, [
    { x: g.nodes["Notify"].cx, y: g.nodes["Notify"].cy },
    { x: g.nodes["Data"].cx, y: g.nodes["Data"].cy },
  ]);
  // 假伺服器：壓住回應 1.2 秒再回「不落盤」的錯誤（方便重複驗證）
  await page.route("**/api/format", async (route) => {
    await new Promise((r) => setTimeout(r, 1_200));
    await route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "測試用：先不套用" }),
    });
  });
  const formatRequests = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/format")) formatRequests.push(r.url());
  });
  const btn = page.locator("#btn-format");
  await btn.click(); // 第一趟起飛
  await expect(btn).toBeDisabled();
  await expect(btn).toHaveText("整理中…");
  await btn.click({ force: true }).catch(() => {}); // 飛行中再按：必須被擋下
  // 飛行中畫新筆畫也要被擋下（成功重繪會清墨水，畫了會無聲消失）
  await strokeThrough(page, [
    { x: g.nodes["App"].cx, y: g.nodes["App"].cy },
    { x: g.nodes["Match"].cx, y: g.nodes["Match"].cy },
  ]);
  await expect(page.locator("#hint")).toContainText("整理中");
  await page.waitForTimeout(1_800); // 等回應收尾
  expect(formatRequests.length).toBe(1); // 只有一個請求出門
  await expect(btn).toBeEnabled();
  await expect(btn).toHaveText("整理（1）"); // 錯誤時手勢保留、計數還在（飛行中那筆沒進來）
  await page.unroute("**/api/format");
});

// ── ⑱ 重複邊不疊加（真實整理往返，驗改寫器去重）────────────────────────────
test("⑱ 對既有的 App→Match 邊再畫一條連線 → 整理後檔案裡那條邊仍只有一條", async ({
  page,
}) => {
  const g = await readGeom(page);
  await strokeThrough(page, [
    { x: g.nodes["App"].cx, y: g.nodes["App"].cy },
    { x: g.nodes["Match"].cx, y: g.nodes["Match"].cy },
  ]);
  await captureFormatPayload(page, () => page.locator("#btn-format").click());
  await expect(page.locator("#toast")).toContainText("已整理成乾淨圖", {
    timeout: 60_000,
  });
  const mmd = await fetchMmd(page, ARCH_FILE);
  const occurrences = mmd.split("App --> Match").length - 1;
  expect(occurrences).toBe(1); // 沒有被寫成兩條
  await waitForEdge(page, "App", "Match", true); // 邊本身還在
});

// ── ⑲ Ctrl+Y 重做：復原掉的筆畫連手勢一起找回 ───────────────────────────────
test("⑲ 畫線 → Ctrl+Z 復原 → Ctrl+Y 重做 → 手勢回來、照常送出", async ({
  page,
}) => {
  const g = await readGeom(page);
  await strokeThrough(page, [
    { x: g.nodes["Notify"].cx, y: g.nodes["Notify"].cy },
    { x: g.nodes["Data"].cx, y: g.nodes["Data"].cy },
  ]);
  await expect(page.locator("#btn-format")).toHaveText("整理（1）");
  await page.keyboard.press("Control+z");
  await expect(page.locator("#btn-format")).toHaveText("整理");
  await page.keyboard.press("Control+y");
  await expect(page.locator("#btn-format")).toHaveText("整理（1）");
  // 假路由攔 payload：重做找回的手勢真的會送出
  await page.route("**/api/format", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "測試用：先不套用" }),
    })
  );
  const payload = await captureFormatPayload(page, () =>
    page.locator("#btn-format").click()
  );
  const connect = payload.gestures.find((x) => x.kind === "connect");
  expect(connect).toBeTruthy();
  expect(connect.from).toBe("Notify");
  expect(connect.to).toBe("Data");
  await page.unroute("**/api/format");
});

// ── ⑳ 輸入框不出界：靠右緣／下緣點擊仍整個可見，畫面也不亂捲 ────────────────
test("⑳ 靠視窗右緣與下緣點擊 → 輸入框整個留在可視範圍內、容器不自動水平捲動", async ({
  page,
}) => {
  const viewport = page.viewportSize();
  // 下緣
  await page.mouse.click(Math.floor(viewport.width / 2), viewport.height - 6);
  const input = page.locator("#text-input");
  await expect(input).toBeVisible();
  let box = await input.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  await input.press("Escape");
  // 右緣
  const scrollBefore = await page.evaluate(
    () => document.getElementById("canvas-wrap").scrollLeft
  );
  await page.mouse.click(viewport.width - 6, 400);
  await expect(input).toBeVisible();
  box = await input.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  const scrollAfter = await page.evaluate(
    () => document.getElementById("canvas-wrap").scrollLeft
  );
  expect(scrollAfter).toBe(scrollBefore); // preventScroll：圖面沒有在游標下滑走
  await input.press("Escape");
});

// ── ㉑ 沒對到目標的字不丟：字留在輸入框，Esc 才放棄 ─────────────────────────
test("㉑ 在空白處打字 Enter → 提示沒對到，但字還在輸入框裡可以再試", async ({
  page,
}) => {
  // 畫布左上角（svg 外的留白）：離所有框與線都很遠
  const inkBox = await page.locator("#ink").boundingBox();
  await page.mouse.click(inkBox.x + 15, inkBox.y + 15);
  const input = page.locator("#text-input");
  await expect(input).toBeVisible();
  await input.fill("找不到目標的一段字");
  await input.press("Enter");
  await expect(input).toBeVisible(); // 沒被收掉
  await expect(input).toHaveValue("找不到目標的一段字"); // 字沒被丟掉
  await expect(page.locator("#hint")).toContainText("沒對到");
  await input.press("Escape");
  await expect(input).toBeHidden();
});

// ── ㉒ 主題下拉顯示現況（真實整理往返）──────────────────────────────────────
test("㉒ 套用「沉穩」後下拉顯示沉穩；切到沒設主題的圖 → 退回占位", async ({
  page,
}) => {
  await page.selectOption("#sel-theme", "calm");
  await waitForNodeFill(page, CALM_FILL);
  await expect(page.locator("#sel-theme")).toHaveValue("calm"); // 不再彈回占位
  await page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`).click();
  await waitForNode(page, "Alpha");
  await expect(page.locator("#sel-theme")).toHaveValue(""); // 這張沒設過主題
});

// ── ㉓ 目前圖名指示與同名圖區分 ─────────────────────────────────────────────
test("㉓ 頂欄與分頁標題顯示目前圖名；清單項目以檔名小字區分兩張同名圖", async ({
  page,
}) => {
  await expect(page.locator("#current-diagram")).toContainText("架構總覽");
  expect(await page.title()).toContain("架構總覽");
  // 兩張圖在 fixture 中同名（同一種圖畫兩張），靠檔名小字區分
  await expect(
    page.locator(`.gallery-item[data-file="${ARCH_FILE}"]`)
  ).toContainText("00-arch.mmd");
  await expect(
    page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`)
  ).toContainText("01-pair.mmd");
});

// ── ㉔ 視窗縮放：墨水跟著節點走、畫布不留幽靈捲動區 ─────────────────────────
test("㉔ 畫線後把視窗縮窄 → 筆畫跟著節點移動；畫布縮回、不留水平幽靈捲動", async ({
  page,
}) => {
  const g = await readGeom(page);
  const from = g.nodes["Notify"];
  const to = g.nodes["Data"];
  await strokeThrough(page, [
    { x: from.cx, y: from.cy },
    { x: to.cx, y: to.cy },
  ]);
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForTimeout(400); // 等 resize → 重量測 → 墨水搬家
  // 筆畫起點應該跟著 Notify 節點的新位置走（在其中心附近找得到墨水）
  const g2 = await readGeom(page);
  const cx = g2.nodes["Notify"].cx;
  const cy = g2.nodes["Notify"].cy;
  const inked = await page.evaluate(
    ({ cx, cy }) => {
      const ink = document.getElementById("ink");
      const rect = ink.getBoundingClientRect();
      const c = ink.getContext("2d");
      const x = Math.round(cx - rect.left);
      const y = Math.round(cy - rect.top);
      const data = c.getImageData(x - 8, y - 8, 16, 16).data;
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true; // 有任何不透明像素＝墨水在
      }
      return false;
    },
    { cx, cy }
  );
  expect(inked).toBe(true);
  // 畫布不再棘輪：縮窄後不留一大條水平幽靈捲動區
  const scroll = await page.evaluate(() => {
    const wrap = document.getElementById("canvas-wrap");
    return { scrollWidth: wrap.scrollWidth, clientWidth: wrap.clientWidth };
  });
  expect(scroll.scrollWidth).toBeLessThanOrEqual(scroll.clientWidth + 2);
});

// ── ㉕ 外部寫入壞語法：留舊圖、提醒一次、不累積錯誤殘骸 ─────────────────────
test("㉕ 外部寫入壞語法 → 舊圖保留、toast 提醒一次、無錯誤圖殘骸；修好自動復原", async ({
  page,
}) => {
  fs.writeFileSync(path.join(DOSSIER, ARCH_FILE), "flowchart TD\n  A-->\n", "utf-8");
  await expect(page.locator("#toast")).toContainText("語法錯誤", {
    timeout: 8_000,
  });
  // 舊圖還在（沒被爛內容蓋掉）
  const svgText = await page.evaluate(
    () => document.querySelector("#diagram svg").textContent
  );
  expect(svgText).toContain("媒合服務");
  // 等 toast 自己消失後再等兩輪輪詢：不得重複轟炸
  await expect(page.locator("#toast")).toBeHidden({ timeout: 6_000 });
  await page.waitForTimeout(4_500);
  await expect(page.locator("#toast")).toBeHidden();
  // 沒有累積 mermaid 的「Syntax error」錯誤圖殘骸
  const debris = await page.evaluate(
    () =>
      document.querySelectorAll('body > div[id^="dm"]').length +
      document.querySelectorAll('svg[aria-roledescription="error"]').length
  );
  expect(debris).toBe(0);
  // 檔案修好 → 幾秒內自動復原
  fs.writeFileSync(path.join(DOSSIER, ARCH_FILE), pristineOf(ARCH_FILE), "utf-8");
  await page.waitForFunction(
    () => {
      const svg = document.querySelector("#diagram svg");
      return !!svg && svg.textContent.includes("媒合服務");
    },
    null,
    { timeout: 10_000 }
  );
});

// ── ㉖ 斷線橫幅的重啟指令是「真的」──────────────────────────────────────────
test("㉖ 橫幅重啟指令由伺服器代入實際卷宗路徑，不再是寫死占位", async ({ page }) => {
  const cmd = await page.locator("#restart-cmd").textContent();
  expect(cmd).toContain("viewer_server.py");
  expect(cmd).toContain("--dossier");
  expect(cmd).not.toContain("__RESTART_CMD__");
  expect(cmd).not.toContain("<你的卷宗資料夾>"); // 已代入真路徑
  // 實際卷宗資料夾名稱要出現在指令裡（開發路徑=e2e-dossier、佈署路徑=e2e-deployed）
  expect(cmd).toContain(path.basename(DOSSIER));
});

// ── ㉗ 孤兒圖（未登記）講清楚：清單標唯讀、整理快速失敗、訊息白話 ───────────
test("㉗ 未登記的圖：清單標「未登記」；畫了按整理 → 快速回白話錯誤、檔案不動", async ({
  page,
}) => {
  const orphan = path.join(DOSSIER, "diagrams", "02-orphan.mmd");
  const orphanSrc = 'flowchart TD\n    O1["甲"]\n    O2["乙"]\n';
  try {
    fs.writeFileSync(orphan, orphanSrc, "utf-8");
    const item = page.locator('.gallery-item[data-file="diagrams/02-orphan.mmd"]');
    await expect(item).toBeVisible({ timeout: 10_000 });
    await expect(item).toContainText("未登記");
    await item.click();
    await waitForNode(page, "O1");
    await page.waitForTimeout(300);
    const g = await readGeom(page);
    await strokeThrough(page, [
      { x: g.nodes["O1"].cx, y: g.nodes["O1"].cy },
      { x: g.nodes["O2"].cx, y: g.nodes["O2"].cy },
    ]);
    const started = Date.now();
    await captureFormatPayload(page, () => page.locator("#btn-format").click());
    await expect(page.locator("#toast")).toContainText("還沒登記", {
      timeout: 10_000,
    });
    // 快速失敗：不用等改寫＋語法檢查跑完（那要好幾秒）
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(fs.readFileSync(orphan, "utf-8")).toBe(orphanSrc); // 檔案一字未動
  } finally {
    if (fs.existsSync(orphan)) fs.unlinkSync(orphan);
  }
});

// ── ㉘ 手勢說明面板 ─────────────────────────────────────────────────────────
test("㉘ 按「？ 手勢說明」出現速查表，Esc 收起", async ({ page }) => {
  const legend = page.locator("#legend");
  await expect(legend).toBeHidden();
  await page.locator("#btn-help").click();
  await expect(legend).toBeVisible();
  await expect(legend).toContainText("打個叉");
  await page.keyboard.press("Escape");
  await expect(legend).toBeHidden();
});
