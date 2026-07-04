// C-15 檢視器 E2E 設定（驗收 8）。
//
// 白話：這支設定做兩件事——(1) 先用真的卷宗寫入器（dossier.py）生一份 fixture 卷宗，
// 再用真的檢視器伺服器（viewer_server.py）把它服務在 127.0.0.1:8791；(2) 叫瀏覽器
// （chromium）連上去，真的在畫布上畫線／圈選／劃叉／寫字，驗證整條接力線都對。
//
// 只用 `playwright` 這一個套件：測試 API（test/expect/defineConfig）走 `playwright/test`
// 子路徑，不必額外裝 `@playwright/test`。
const path = require("path");
const { defineConfig } = require("playwright/test");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const PORT = 8791;
const BASE_URL = `http://127.0.0.1:${PORT}`;

// webServer 指令：先生 fixture（idempotent），成功後才啟伺服器。用 && 串接，
// 確保卷宗一定先存在，viewer_server 啟動時才綁得到（否則 build_server 會 fail-closed）。
const GEN_FIXTURE =
  "python src/jarvis/scripts/dossier.py write" +
  " --dossier out/e2e-dossier" +
  " --update tests/viewer-e2e/fixture-update.json";
const START_SERVER =
  "python src/jarvis/scripts/viewer_server.py" +
  " --dossier out/e2e-dossier" +
  ` --port ${PORT} --no-open`;

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "**/*.spec.js",
  // 失敗截圖／trace 等產出放進已被 .gitignore 的 out/，不弄髒 repo。
  outputDir: path.join(REPO_ROOT, "out", "e2e-test-results"),
  // 手勢會透過 /api/format 真的改寫並落盤（共用同一份卷宗），故序列跑、避免互踩。
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // 每次 format 都會走真的 mmdc 渲染做語法檢查（慢），放寬逾時。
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
    command: `${GEN_FIXTURE} && ${START_SERVER}`,
    cwd: REPO_ROOT,
    url: `${BASE_URL}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
