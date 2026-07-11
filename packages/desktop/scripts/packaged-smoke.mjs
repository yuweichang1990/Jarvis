// X-03 打包產物煙霧（手動腳本）：用 electron-builder 產出的 jarvis.exe 真開一次，
// 驗證 isPackaged 分支的資源路徑（process.resourcesPath/app-dist）真的載得起 app。
// 用法：node packages/desktop/scripts/packaged-smoke.mjs（需先 npm run desktop:package）
import { _electron as electron } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const EXE = path.join(here, "..", "..", "..", "out", "desktop-dist", "win-unpacked", "jarvis.exe");

const rootBase = mkdtempSync(path.join(tmpdir(), "jarvis-packaged-smoke-"));
const app = await electron.launch({
  executablePath: EXE,
  args: [],
  env: { ...process.env, JARVIS_DESKTOP_ROOT: rootBase },
});
try {
  const page = await app.firstWindow();
  await page.waitForSelector('[data-testid="app-shell"]', { timeout: 60_000 });
  console.log("PACKAGED SMOKE OK — 打包後的 jarvis.exe 開窗並載入 app-shell 成功");
} finally {
  await app.close();
  rmSync(rootBase, { recursive: true, force: true });
}
