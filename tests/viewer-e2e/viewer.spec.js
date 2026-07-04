// C-15 檢視器 E2E（驗收 8）——真的在畫布上畫、真的走 /api/format 接力、真的重繪。
//
// 白話導讀：
//   這四條測試把「使用者拿筆在圖上亂畫」整段跑一遍。每一條都用真的滑鼠事件在
//   透明畫布（#ink）上畫，讓前端的幾何對位器把墨水算成「帶錨點手勢」，按「整理」
//   送到本機伺服器，伺服器再交給改寫器→語法檢查→卷宗寫入器，最後把乾淨圖重畫回來。
//
//   ① 兩框畫線＋寫標籤 → connect（from/to 正確、confidence≥0.6）→ 重繪多一條邊。
//   ② 圈兩框＋命名   → group（members 恰兩個）→ 重繪出現 subgraph（cluster）。
//   ③ 在一條邊上劃叉 → delete（target=edge:App->Match）→ 重繪後那條邊消失。
//   ④ 模糊筆畫       → 伺服器回問句、頁面浮出確認列；未確認前檔案一字不動，
//                      按下確認才真的改。
//
//   座標一律「當場量」：用前端自己的 Geometry.buildRegistry 讀出每個框／每條邊在
//   畫面上的真實位置（client 座標），再據此送滑鼠事件，因此不寫死像素、不怕版面位移。

const fs = require("fs");
const path = require("path");
const { test, expect } = require("playwright/test");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DOSSIER = path.join(REPO_ROOT, "out", "e2e-dossier");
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
