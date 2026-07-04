// 檢視器 E2E——「佈署路徑」設定檔（跑的 spec 與開發路徑完全同一份）。
//
// 白話：開發路徑（playwright.config.js）直接跑 src/ 裡的程式；這支設定檔改測
// 「使用者實際拿到的東西」——先用 install-skill.ps1 把 src/jarvis/ 佈署成
// .claude/skills/jarvis/，再用「佈署後的」卷宗寫入器造一份 e2e 卷宗、
// 用「佈署後的」檢視器伺服器把它服務起來。兩條路徑都綠，才能說
// 「開發版沒壞、佈署版也沒壞」。
//
// 為什麼佈署與造卷宗放在 webServer 指令鏈、而不是 globalSetup？
// 因為 Playwright 的啟動順序是「先啟 webServer、再跑 globalSetup」
// （plugin setup 排在 globalSetup 之前）——若把 install 放 globalSetup，
// 乾淨環境下 webServer 會先去啟一個還不存在的佈署版伺服器、直接失敗。
// 所以用 && 串起來：佈署成功 → 卷宗造好 → 伺服器才啟動（哪一步敗都不往下走）。
const path = require("path");
const { defineConfig } = require("playwright/test");

// 告訴同一份 spec：這一輪的卷宗在 out/e2e-deployed（spec 依此還原 fixture）。
// 設在 config 載入時即可——webServer／worker 都是本行程的子行程，繼承環境變數。
process.env.JARVIS_E2E_DOSSIER = path.join("out", "e2e-deployed");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
// 佈署路徑固定用 8792：不與開發路徑（8791）、手動起的伺服器（預設 8765）互撞。
const PORT = 8792;
const BASE_URL = `http://127.0.0.1:${PORT}`;

// ① 佈署：src/jarvis/ → .claude/skills/jarvis/（整份重建，先清後拷）
const INSTALL_SKILL =
  "powershell -ExecutionPolicy Bypass -File scripts/install-skill.ps1";
// ② 造卷宗：用「佈署後的」dossier.py（真的走佈署產物，不是 src/）
const GEN_FIXTURE =
  "python .claude/skills/jarvis/scripts/dossier.py write" +
  " --dossier out/e2e-deployed" +
  " --update tests/viewer-e2e/fixture-update.json";
// ③ 啟伺服器：用「佈署後的」viewer_server.py（靜態檔也來自佈署目錄）
const START_SERVER =
  "python .claude/skills/jarvis/scripts/viewer_server.py" +
  " --dossier out/e2e-deployed" +
  ` --port ${PORT} --no-open`;

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "**/*.spec.js",
  outputDir: path.join(REPO_ROOT, "out", "e2e-deployed-test-results"),
  // 手勢會真的改寫並落盤（共用同一份卷宗），故序列跑、避免互踩。
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // 每次 format 都走真的 mmdc 渲染做語法檢查（慢），放寬逾時。
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    browserName: "chromium",
    headless: true,
    viewport: { width: 1280, height: 900 },
    actionTimeout: 20_000,
  },
  projects: [{ name: "chromium" }],
  webServer: {
    command: `${INSTALL_SKILL} && ${GEN_FIXTURE} && ${START_SERVER}`,
    cwd: REPO_ROOT,
    url: `${BASE_URL}/`,
    // 佈署路徑的重點就是「每次都重新佈署再測」——不重用舊行程（舊行程＝舊佈署）。
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
