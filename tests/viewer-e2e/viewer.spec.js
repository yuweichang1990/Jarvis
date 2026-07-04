// C-15 檢視器 E2E（驗收 8）——真的在畫布上畫、真的走 /api/format 接力、真的重繪。
//
// 白話導讀：
//   這些測試把「使用者拿筆在圖上亂畫」整段跑一遍。每一條都用真的滑鼠事件在
//   透明畫布（#ink）上畫，讓前端的幾何對位器把墨水算成「帶錨點手勢」，按「整理」
//   送到本機伺服器，伺服器再交給改寫器→語法檢查→卷宗寫入器，最後把乾淨圖重畫回來。
//
//   ① 兩框畫線＋寫標籤 → connect（from/to 正確、confidence≥0.6）→ 重繪多一條邊。
//   ② 圈兩框＋命名   → group（members 恰兩個）→ 重繪出現 subgraph（cluster）。
//   ③ 在一條邊上劃叉 → delete（target=edge:App->Match）→ 重繪後那條邊消失。
//   ④ 模糊筆畫       → 伺服器回問句、頁面浮出確認列；未確認前檔案一字不動，
//                      按下確認才真的改。
//   ⑤ 主題選色       → style/theme 手勢 → mmd 首行寫進 %%{init}%% 色票、
//                      SVG 節點真的換色。
//   ⑥ 換方向         → style/direction 手勢 → mmd 標頭方向真的切換（來回兩次）。
//   ⑦ 組合不互毀     → 先換主題再畫新連線，mmd 同時保有色票與新邊。
//   ⑧ 斷線 UX        → 伺服器行程不在（連線層失敗）→ 常駐橫幅浮出、含重啟指令；
//                      連線恢復後橫幅自動收掉。
//   ⑨ 未選圖護欄     → 沒選圖就動主題／方向／整理 → 白話 toast、且完全不打 API。
//   ⑩ Ctrl+Z 復原    → 畫了連線就 Ctrl+Z 反悔 → 按整理被前端擋下（白話提示、
//                      完全不打 API）；再畫一次 → 正常送出、重繪多一條邊。
//   ⑪ 橡皮擦＋復原   → 畫兩條線、橡皮擦擦掉第一條 → payload 只含第二條；
//                      Ctrl+Z 把被擦的找回 → payload 兩條齊，真的整理後兩條邊都上圖。
//
//   座標一律「當場量」：用前端自己的 Geometry.buildRegistry 讀出每個框／每條邊在
//   畫面上的真實位置（client 座標），再據此送滑鼠事件，因此不寫死像素、不怕版面位移。
//
//   同一份 spec 跑兩條路徑：開發路徑（playwright.config.js，直接跑 src/）與
//   佈署路徑（playwright.deployed.config.js，先 install-skill 再跑 .claude/skills/）。
//   卷宗目錄由環境變數 JARVIS_E2E_DOSSIER 切換（佈署設定檔會設定它）。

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

// 依 file 找出這張圖的出廠 mermaid 文字（單一真相源＝fixture-update.json）。
function pristineOf(file) {
  const d = FIXTURE.diagrams.find((x) => x.file === file);
  if (!d) throw new Error(`fixture 沒有 ${file}`);
  return d.mermaid;
}

const ARCH_FILE = "diagrams/00-arch.mmd";
const PAIR_FILE = "diagrams/01-pair.mmd";

// ── 前端幾何：把畫面上每個框／每條邊的 client 座標讀出來（和 App 用同一套算法）──
async function readGeom(page) {
  return page.evaluate(() => {
    const svg = document.querySelector("#diagram svg");
    // originRect 用 {0,0} → 登記簿座標就等於 client（視窗）座標，可直接餵滑鼠事件。
    const reg = window.Geometry.buildRegistry(svg, { left: 0, top: 0 });
    const nodes = {};
    reg.nodes.forEach((n) => {
      nodes[n.id] = {
        x: n.rect.x,
        y: n.rect.y,
        w: n.rect.w,
        h: n.rect.h,
        cx: n.rect.x + n.rect.w / 2,
        cy: n.rect.y + n.rect.h / 2,
      };
    });
    const edges = reg.edges.map((e) => ({
      from: e.from,
      to: e.to,
      points: e.points,
    }));
    return { nodes, edges };
  });
}

// 等某張圖渲染好、且該框已進到座標登記簿（保證幾何可用）。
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

// 等重繪後，某條 from→to 的邊「存在／消失」。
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

// ── 滑鼠手勢原語（都在 #ink 上真的畫）──────────────────────────────────────────
async function strokeThrough(page, points) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (let i = 1; i < points.length; i++) {
    await page.mouse.move(points[i].x, points[i].y, { steps: 6 });
  }
  await page.mouse.up();
}

// 點一下（不移動）→ 前端會當成「要寫字」，跳出輸入框；打字後 Enter 送出。
async function typeAt(page, x, y, text) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
  const input = page.locator("#text-input");
  await expect(input).toBeVisible();
  await input.fill(text);
  await input.press("Enter");
}

async function clickFormat(page) {
  await page.locator("#btn-format").click();
}

// 攔一次 POST /api/format，取出送出的 payload（不擋，讓它照常送出、照常重繪）。
async function captureFormatPayload(page, action) {
  const [req] = await Promise.all([
    page.waitForRequest(
      (r) => r.url().includes("/api/format") && r.method() === "POST"
    ),
    action(),
  ]);
  return JSON.parse(req.postData());
}

// 用頁面內的 fetch 直接 GET /api/diagram，取回這張圖「落盤後」的 mmd 原文。
async function fetchMmd(page, file) {
  return page.evaluate(async (f) => {
    const res = await fetch("/api/diagram?file=" + encodeURIComponent(f));
    const data = await res.json();
    return data.content;
  }, file);
}

// 讀畫面上第一個節點形狀的實際填色（電腦算出來的 computed style）。
async function nodeFill(page) {
  return page.evaluate(() => {
    const shape = document.querySelector(
      "#diagram svg g.node rect, #diagram svg g.node path"
    );
    return shape ? getComputedStyle(shape).fill : null;
  });
}

// 「沉穩」主題的節點主色 #dbe4ee，換算成 computed style 的 rgb 寫法。
const CALM_FILL = "rgb(219, 228, 238)";
// 「暖色」主題的節點主色 #fdebd0（⑦ 反向驗證用）。
const WARM_FILL = "rgb(253, 235, 208)";

// 等到畫面上節點的填色變成指定顏色（＝主題重繪完成的證據）。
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

// ── 每條測試前：把兩張圖還原成出廠內容、載入頁面、等第一張圖畫好 ────────────────
test.beforeEach(async ({ page }) => {
  for (const d of FIXTURE.diagrams) {
    fs.writeFileSync(path.join(DOSSIER, d.file), d.mermaid, "utf-8");
  }
  await page.goto("/");
  await page.waitForSelector("#diagram svg g.node", { timeout: 30_000 });
  await waitForNode(page, "App"); // 預設載入第一張圖 00-arch
  await page.waitForTimeout(300); // 讓 canvas 鋪好（sizeInkToContent 在 rAF 後）
});

// ── ① 連線＋標籤 ───────────────────────────────────────────────────────────────
test("① 兩框畫線並寫標籤 → connect（from/to 正確、confidence≥0.6）→ 重繪多一條邊", async ({
  page,
}) => {
  const g = await readGeom(page);
  const from = g.nodes["Notify"];
  const to = g.nodes["Data"];

  // 從 Notify 中心拉一條線到 Data 中心
  await strokeThrough(page, [
    { x: from.cx, y: from.cy },
    { x: to.cx, y: to.cy },
  ]);

  // 在這條線的中點寫個標籤（前端會把字接成這條線的 |標籤|）
  const midX = (from.cx + to.cx) / 2;
  const midY = (from.cy + to.cy) / 2;
  await typeAt(page, midX, midY, "回報");

  // 按「整理」，攔下送出的 payload
  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const connect = payload.gestures.find((x) => x.kind === "connect");
  expect(connect, "payload 應含一個 connect 手勢").toBeTruthy();
  expect(connect.from).toBe("Notify");
  expect(connect.to).toBe("Data");
  expect(connect.confidence).toBeGreaterThanOrEqual(0.6);
  expect(connect.text).toBe("回報"); // 「輸入標籤」真的接到這條線上

  // 回應後 SVG 重繪，且多了一條 Notify→Data 的邊
  await waitForEdge(page, "Notify", "Data", true);
});

// ── ② 圈選＋命名 ───────────────────────────────────────────────────────────────
test("② 圈兩框並命名「信任模組」 → group（members 恰兩個）→ 重繪出現 subgraph", async ({
  page,
}) => {
  const g = await readGeom(page);
  const ids = ["App", "Match"];
  const rects = ids.map((id) => g.nodes[id]);
  const margin = 15;
  const minx = Math.min(...rects.map((r) => r.x)) - margin;
  const maxx = Math.max(...rects.map((r) => r.x + r.w)) + margin;
  const miny = Math.min(...rects.map((r) => r.y)) - margin;
  const maxy = Math.max(...rects.map((r) => r.y + r.h)) + margin;

  // 畫一個把 App、Match 都圈進去的封閉方框（頭尾回到起點＝封閉曲線）
  await strokeThrough(page, [
    { x: minx, y: miny },
    { x: maxx, y: miny },
    { x: maxx, y: maxy },
    { x: minx, y: maxy },
    { x: minx, y: miny },
  ]);

  // 在圈內（兩框中間的空白）點一下寫名字，前端把它接成這一組的名稱
  const nameX = (g.nodes["App"].cx + g.nodes["Match"].cx) / 2;
  const nameY = (g.nodes["App"].cy + g.nodes["Match"].cy) / 2;
  await typeAt(page, nameX, nameY, "信任模組");

  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const group = payload.gestures.find((x) => x.kind === "group");
  expect(group, "payload 應含一個 group 手勢").toBeTruthy();
  expect(group.members.slice().sort()).toEqual(["App", "Match"]);
  expect(group.members).toHaveLength(2);
  expect(group.name).toBe("信任模組");

  // 重繪後 SVG 出現 subgraph（mermaid 以 g.cluster 呈現），且標題是「信任模組」
  await page.waitForFunction(
    () => {
      const svg = document.querySelector("#diagram svg");
      if (!svg) return false;
      return (
        svg.querySelectorAll("g.cluster").length >= 1 &&
        svg.textContent.includes("信任模組")
      );
    },
    null,
    { timeout: 60_000 }
  );
});

// ── ③ 在邊上劃叉 → 刪邊 ────────────────────────────────────────────────────────
test("③ 在一條邊上劃叉 → delete（target=edge:App->Match）→ 重繪後該邊消失", async ({
  page,
}) => {
  const g = await readGeom(page);
  const edge = g.edges.find((e) => e.from === "App" && e.to === "Match");
  expect(edge, "應找得到 App→Match 這條邊").toBeTruthy();
  const mid = edge.points[Math.floor(edge.points.length / 2)];

  // 在邊的中點畫一個小小的「叉」（單一筆畫自交，且緊貼著這條邊）
  const h = 5;
  await strokeThrough(page, [
    { x: mid.x - h, y: mid.y - h },
    { x: mid.x + h, y: mid.y + h }, // 對角線一：↘
    { x: mid.x + h, y: mid.y - h }, // 移到右上
    { x: mid.x - h, y: mid.y + h }, // 對角線二：↙（與對角線一相交＝打叉）
  ]);

  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const del = payload.gestures.find((x) => x.kind === "delete");
  expect(del, "payload 應含一個 delete 手勢").toBeTruthy();
  expect(del.target).toBe("edge:App->Match");

  // 重繪後這條邊不見了（其他邊仍在）
  await waitForEdge(page, "App", "Match", false);
});

// ── ④ 模糊筆畫 → 先問；未確認前不改，確認後才改 ────────────────────────────────
test("④ 模糊筆畫 → 回 question、浮出確認列；未確認前 mmd 不變，按確認後才改", async ({
  page,
}) => {
  // 切到刻意把兩框排很近的 01-pair（讓連線起點同時擦到兩個框 → 歧義、低信心）
  await page.locator(`.gallery-item[data-file="${PAIR_FILE}"]`).click();
  await waitForNode(page, "Alpha");
  await page.waitForTimeout(300);

  const pairPath = path.join(DOSSIER, PAIR_FILE);
  const pristine = pristineOf(PAIR_FILE);
  expect(fs.readFileSync(pairPath, "utf-8")).toBe(pristine); // 起點乾淨

  // 由上框下緣往下 35% 進到兩框窄縫起筆（同時貼近兩框＝歧義），拉到下框中心
  const g = await readGeom(page);
  const ns = Object.values(g.nodes).sort((a, b) => a.y - b.y);
  const up = ns[0];
  const lo = ns[1];
  const startX = up.cx;
  const startY = up.y + up.h + 0.35 * (lo.y - (up.y + up.h));
  await strokeThrough(page, [
    { x: startX, y: startY },
    { x: lo.cx, y: lo.cy },
  ]);

  // 按整理 → 攔 payload（confidence 應 < 0.6），伺服器回問句、頁面浮出確認列
  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const connect = payload.gestures.find((x) => x.kind === "connect");
  expect(connect, "payload 應含一個 connect 手勢").toBeTruthy();
  expect(connect.confidence).toBeLessThan(0.6);

  const confirmBar = page.locator("#confirm-bar");
  await expect(confirmBar).toBeVisible({ timeout: 30_000 });

  // 未確認前：檔案一字不動（question 分支不落盤）
  expect(fs.readFileSync(pairPath, "utf-8")).toBe(pristine);

  // 按「對，就這樣」→ 以 confidence=1.0 重送 → 真的改寫落盤、重繪出現新邊
  await page.locator("#confirm-yes").click();
  await waitForEdge(page, "Alpha", "Beta", true);

  const after = fs.readFileSync(pairPath, "utf-8");
  expect(after).not.toBe(pristine);
  expect(after).toContain("Alpha --> Beta");
});

// ── ⑤ 主題選色 → style/theme 手勢 → init 色票落盤、SVG 真的換色 ─────────────────
test("⑤ 下拉選「沉穩」 → style/theme 手勢 → mmd 首行含 %%{init 與 #dbe4ee、節點換色", async ({
  page,
}) => {
  // 先記下換色前的節點填色（深色主題），待會要斷言「真的變了」
  const fillBefore = await nodeFill(page);
  expect(fillBefore).toBeTruthy();
  expect(fillBefore).not.toBe(CALM_FILL);

  // 從下拉選「沉穩」（value=calm），攔下送出的 payload
  const payload = await captureFormatPayload(page, () =>
    page.selectOption("#sel-theme", "calm")
  );
  expect(payload.gestures).toHaveLength(1);
  const g = payload.gestures[0];
  expect(g.kind).toBe("style");
  expect(g.property).toBe("theme");
  expect(g.value).toBe("calm");

  // 重繪完成的證據：節點填色變成沉穩主題的主色 #dbe4ee
  await waitForNodeFill(page, CALM_FILL);

  // 落盤的證據：mmd 首行是本層代管的 init 行，帶著沉穩色票
  const mmd = await fetchMmd(page, ARCH_FILE);
  const firstLine = mmd.split("\n")[0];
  expect(firstLine).toContain("%%{init");
  expect(firstLine).toContain("#dbe4ee");
});

// ── ⑥ 換方向 → style/direction 手勢 → mmd 標頭真的切換（來回兩次）───────────────
test("⑥ 按「⇄ 換方向」兩次 → 標頭 TD→LR→TB 都真的寫進 mmd", async ({ page }) => {
  // 00-arch 出廠是 flowchart TD（直向）→ 第一次按會切成橫向 LR
  let payload = await captureFormatPayload(page, () =>
    page.locator("#btn-direction").click()
  );
  let g = payload.gestures[0];
  expect(g.kind).toBe("style");
  expect(g.property).toBe("direction");
  expect(g.value).toBe("LR");

  // 等成功 toast（它在重繪完成後才出現＝前端的 currentCode 已更新，可再按一次）
  await expect(page.locator("#toast")).toContainText("已把整張圖改成橫向", {
    timeout: 60_000,
  });
  let mmd = await fetchMmd(page, ARCH_FILE);
  expect(mmd.split("\n")[0].trim()).toBe("flowchart LR");

  // 再按一次：橫向 LR → 直向 TB
  payload = await captureFormatPayload(page, () =>
    page.locator("#btn-direction").click()
  );
  g = payload.gestures[0];
  expect(g.property).toBe("direction");
  expect(g.value).toBe("TB");

  await expect(page.locator("#toast")).toContainText("已把整張圖改成直向", {
    timeout: 60_000,
  });
  mmd = await fetchMmd(page, ARCH_FILE);
  expect(mmd.split("\n")[0].trim()).toBe("flowchart TB");
});

// ── ⑦ 組合不互毀：先換主題，再畫一條新連線 → 色票與新邊同時保住 ─────────────────
test("⑦ 先選主題再畫線整理 → mmd 同時保有 init 色票與新邊（樣式與結構互不清掉）", async ({
  page,
}) => {
  // 第一步：換上沉穩主題，等重繪完成（節點換色）
  await page.selectOption("#sel-theme", "calm");
  await waitForNodeFill(page, CALM_FILL);
  await page.waitForTimeout(300); // 讓覆蓋畫布跟著新版面重鋪（rAF 後）

  // 第二步：在換色後的圖上畫一條 Notify→Data 的連線，按「整理」
  const geo = await readGeom(page);
  const from = geo.nodes["Notify"];
  const to = geo.nodes["Data"];
  await strokeThrough(page, [
    { x: from.cx, y: from.cy },
    { x: to.cx, y: to.cy },
  ]);
  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const connect = payload.gestures.find((x) => x.kind === "connect");
  expect(connect, "payload 應含一個 connect 手勢").toBeTruthy();
  expect(connect.from).toBe("Notify");
  expect(connect.to).toBe("Data");

  // 重繪後新邊存在，且主題色票沒有被結構改寫洗掉（畫面仍是沉穩色）
  await waitForEdge(page, "Notify", "Data", true);
  await waitForNodeFill(page, CALM_FILL);

  // 落盤的 mmd 同時保有 init 色票（樣式）與新邊（結構）
  const mmd = await fetchMmd(page, ARCH_FILE);
  const firstLine = mmd.split("\n")[0];
  expect(firstLine).toContain("%%{init");
  expect(firstLine).toContain("#dbe4ee");
  expect(mmd).toContain("Notify --> Data");

  // ── 反向也要不互毀：先有結構改動（上面剛加的新邊），再換一次主題 ──
  //    主題改寫只換 init 色票，不准把剛加進去的邊洗掉（結構→樣式方向）。
  await page.selectOption("#sel-theme", "warm");
  await waitForNodeFill(page, WARM_FILL); // 暖色主題重繪完成
  const mmd2 = await fetchMmd(page, ARCH_FILE);
  const firstLine2 = mmd2.split("\n")[0];
  expect(firstLine2).toContain("%%{init");
  expect(firstLine2).toContain("#fdebd0"); // 換成暖色色票
  expect(firstLine2).not.toContain("#dbe4ee"); // 舊色票整組換掉、不殘留
  expect(mmd2).toContain("Notify --> Data"); // 剛加的邊還在（沒被樣式改寫洗掉）
});

// ── ⑧ 斷線 UX：伺服器行程不在 → 常駐橫幅（含重啟指令）；恢復 → 自動收掉 ─────────
test("⑧ 伺服器死亡（連線層失敗）→ 常駐橫幅浮出含重啟指令；恢復後橫幅消失", async ({
  page,
}) => {
  const banner = page.locator("#conn-banner");
  const toast = page.locator("#toast");
  await expect(banner).toBeHidden();

  // ── 先驗「另一種失敗」：伺服器活著、只是這件事辦不成（回 JSON error）──
  //    這種要走 3 秒 toast、絕不能掛斷線橫幅（兩種失敗要分清楚）。
  await page.route("**/api/format", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "測試用：伺服器回報的錯誤" }),
    })
  );
  await page.selectOption("#sel-theme", "calm");
  await expect(toast).toContainText("測試用：伺服器回報的錯誤");
  await expect(banner).toBeHidden();
  await page.unroute("**/api/format");

  // ── 再模擬伺服器行程死亡：把 API 全部在連線層掐斷（fetch 會丟 TypeError，
  //    和真實的「行程不在」同一種失敗），輪詢與操作都連不上。
  await page.route("**/api/format", (route) => route.abort("connectionrefused"));
  await page.route("**/api/diagram*", (route) => route.abort("connectionrefused"));

  // 這時候選主題 → 送出失敗 → 常駐橫幅（不是 3 秒 toast）浮出
  await page.selectOption("#sel-theme", "calm");
  await expect(banner).toBeVisible({ timeout: 15_000 });
  await expect(banner).toContainText("連不到本機檢視器伺服器");
  // 橫幅要教使用者怎麼救回來：完整的重啟指令
  await expect(banner).toContainText("viewer_server.py");
  await expect(banner).toContainText("--dossier");

  // 橫幅是「常駐」的：等超過一輪 toast 壽命（3.2 秒）仍然掛著
  await page.waitForTimeout(3500);
  await expect(banner).toBeVisible();

  // 伺服器「復活」：解除攔截後**不做任何操作**——下一輪 2 秒輪詢成功，
  // 橫幅要「自動」收掉、並補一句「連線恢復」toast（不是靠使用者再點一下才收）。
  await page.unroute("**/api/format");
  await page.unroute("**/api/diagram*");
  await expect(banner).toBeHidden({ timeout: 10_000 });
  await expect(toast).toContainText("連線恢復");

  // 恢復後的操作也真的成功（圖真的換上主題色）
  await page.selectOption("#sel-theme", "calm");
  await waitForNodeFill(page, CALM_FILL);
  await expect(banner).toBeHidden();
});

// ── ⑨ 未選圖護欄：沒選圖就動主題／方向／整理 → 白話提示、完全不打 API ───────────
test("⑨ 未選圖就選主題 → toast「先從左邊選一張圖」且不發任何 /api/format 請求", async ({
  page,
}) => {
  // 讓卷宗看起來是空的（回空清單）→ 前端不會自動選第一張圖
  await page.route("**/api/diagrams", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: "[]",
    })
  );
  await page.goto("/");
  await expect(page.locator("#gallery-list .empty")).toHaveText(
    "卷宗裡還沒有圖"
  );

  // 從這裡開始記錄所有 /api/format 請求——應該一個都沒有
  const formatRequests = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/format")) formatRequests.push(r.url());
  });

  const toast = page.locator("#toast");

  // 選主題 → 白話護欄
  await page.selectOption("#sel-theme", "calm");
  await expect(toast).toBeVisible();
  await expect(toast).toHaveText("先從左邊選一張圖");

  // 換方向、按整理也走同一個護欄
  await page.locator("#btn-direction").click();
  await expect(toast).toBeVisible();
  await expect(toast).toHaveText("先從左邊選一張圖");
  await page.locator("#btn-format").click();
  await expect(toast).toBeVisible();
  await expect(toast).toHaveText("先從左邊選一張圖");

  // 稍候片刻再驗證：真的一個 /api/format 請求都沒有發出去
  await page.waitForTimeout(500);
  expect(formatRequests).toEqual([]);
});

// ── ⑩ Ctrl+Z 復原：畫了就反悔 → 前端擋下、不發請求；再畫 → 正常送出 ─────────────
test("⑩ 畫連線後 Ctrl+Z → 按整理被前端擋下（白話提示、不打 API）；再畫 → 正常送出", async ({
  page,
}) => {
  const g = await readGeom(page);
  const from = g.nodes["Notify"];
  const to = g.nodes["Data"];

  // 畫一條 Notify→Data 的連線，然後 Ctrl+Z 反悔（筆畫與衍生手勢一起退）
  await strokeThrough(page, [
    { x: from.cx, y: from.cy },
    { x: to.cx, y: to.cy },
  ]);
  await page.keyboard.press("Control+z");

  // 從這裡開始記錄所有 /api/format 請求——撤銷後按「整理」應該一個都不發
  const formatRequests = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/format")) formatRequests.push(r.url());
  });

  // 按「整理」→ 前端擋下（撤銷後已無手勢）、白話 toast、完全不打 API
  await clickFormat(page);
  const toast = page.locator("#toast");
  await expect(toast).toBeVisible();
  await expect(toast).toHaveText("還沒有可整理的手勢——先在圖上畫點什麼");
  await page.waitForTimeout(500);
  expect(formatRequests).toEqual([]);

  // 再畫一次同一條線 → 這次正常送出，重繪後多一條 Notify→Data 的邊
  await strokeThrough(page, [
    { x: from.cx, y: from.cy },
    { x: to.cx, y: to.cy },
  ]);
  const payload = await captureFormatPayload(page, () => clickFormat(page));
  const connect = payload.gestures.find((x) => x.kind === "connect");
  expect(connect, "payload 應含一個 connect 手勢").toBeTruthy();
  expect(connect.from).toBe("Notify");
  expect(connect.to).toBe("Data");
  await waitForEdge(page, "Notify", "Data", true);
});

// ── ⑪ 橡皮擦＋復原：擦掉第一條 → payload 只剩第二條；Ctrl+Z 找回 → 兩條齊且生效 ──
test("⑪ 畫兩條線、橡皮擦擦第一條 → payload 只含第二條；Ctrl+Z 找回 → payload 兩條齊", async ({
  page,
}) => {
  const g = await readGeom(page);
  const notify = g.nodes["Notify"];
  const data = g.nodes["Data"];
  const app = g.nodes["App"];

  // 第一條（待會要擦掉）：Notify→Data；第二條（要留下）：App→Data
  await strokeThrough(page, [
    { x: notify.cx, y: notify.cy },
    { x: data.cx, y: data.cy },
  ]);
  await strokeThrough(page, [
    { x: app.cx, y: app.cy },
    { x: data.cx, y: data.cy },
  ]);

  // 切到橡皮擦：鈕要亮起（aria-pressed）、畫布游標樣式跟著換（.erasing）
  const eraser = page.locator("#btn-eraser");
  await eraser.click();
  await expect(eraser).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ink")).toHaveClass(/erasing/);

  // 在第一條線靠 Notify 這端 35% 處，垂直劃一小筆穿過它（離第二條線遠遠的）
  const ex = notify.cx + 0.35 * (data.cx - notify.cx);
  const ey = notify.cy + 0.35 * (data.cy - notify.cy);
  await strokeThrough(page, [
    { x: ex, y: ey - 14 },
    { x: ex, y: ey + 14 },
  ]);

  // 再按一次＝放下橡皮擦、退回畫筆
  await eraser.click();
  await expect(eraser).toHaveAttribute("aria-pressed", "false");

  // 先讓 /api/format 回一個「不落盤」的假錯誤：這樣可以連按兩次「整理」檢查
  // payload，而不會第一次就真的改圖、把墨水與復原堆疊清掉。
  await page.route("**/api/format", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "測試用：先不套用" }),
    })
  );

  // 按整理 → payload 只含第二條（App→Data）；被擦掉的第一條連手勢一起消失
  const payload1 = await captureFormatPayload(page, () => clickFormat(page));
  expect(payload1.gestures).toHaveLength(1);
  const only = payload1.gestures[0];
  expect(only.kind).toBe("connect");
  expect(only.from).toBe("App");
  expect(only.to).toBe("Data");

  // Ctrl+Z → 被擦掉的第一條（筆畫＋手勢）回來了 → payload 兩條齊
  await page.keyboard.press("Control+z");
  const payload2 = await captureFormatPayload(page, () => clickFormat(page));
  const connects = payload2.gestures.filter((x) => x.kind === "connect");
  expect(connects).toHaveLength(2);
  const pairs = connects.map((c) => c.from + "->" + c.to).sort();
  expect(pairs).toEqual(["App->Data", "Notify->Data"]);

  // 解除假錯誤，真的整理一次：找回來的手勢要「重新生效」——兩條邊都真的上圖
  await page.unroute("**/api/format");
  await captureFormatPayload(page, () => clickFormat(page));
  await waitForEdge(page, "Notify", "Data", true);
  await waitForEdge(page, "App", "Data", true);
});
