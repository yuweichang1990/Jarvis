// X-03：桌面殼 _electron 煙霧測試設定。不需要 webServer——Playwright 直接啟動 Electron。
import { defineConfig } from "playwright/test";
import * as path from "node:path";

export default defineConfig({
  testDir: __dirname,
  testMatch: ["**/*.e2e.spec.ts"],
  timeout: 120_000,
  retries: 0,
  workers: 1,
  outputDir: path.join(__dirname, "..", "..", "..", "out", "desktop-e2e"),
});
