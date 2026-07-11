// T-25 e2e 基礎建設：對 vite preview（正式 build 產物）跑 Playwright。
// 前置：dist/ 需已建置（根目錄 `npm run test:e2e:app` 會先 build 再跑本設定）。
// 只用 `playwright` 套件的 `playwright/test` 子路徑（與 tests/viewer-e2e 同慣例，
// 不另裝 @playwright/test）。
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "playwright/test";

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(E2E_DIR, "..");
const PORT = 4173;
// Windows 上 vite preview 綁 ::1（IPv6），用 localhost 讓解析自己挑對協定。
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: E2E_DIR,
  testMatch: ["**/*.e2e.spec.ts", "**/*.contract.spec.ts"],
  timeout: 90_000,
  retries: 0,
  workers: 1, // 共用一個 preview server 與畫布狀態，序列跑最穩
  outputDir: path.resolve(APP_DIR, "..", "..", "out", "app-e2e"),
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: "npm run preview",
    cwd: APP_DIR,
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
