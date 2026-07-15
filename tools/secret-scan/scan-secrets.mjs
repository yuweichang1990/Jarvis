#!/usr/bin/env node
// 本機秘密掃描入口（npm run scan:secrets）。
// 白話：找得到 gitleaks 就用它掃整個工作樹；找不到就印安裝指引並以失敗結束——
// 絕不靜默略過假裝通過（fail-closed）。
//
// 可用環境變數 GITLEAKS_BIN 指定 gitleaks 執行檔的完整路徑（例如自行下載的版本）。
//
// 設定檔用 tools/secret-scan/gitleaks-worktree.toml：它繼承根目錄的 .gitleaks.toml
//（CI 用的主設定），再放行本機建置產物目錄。拆兩份的理由見該檔開頭說明。

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 決定要用哪個 gitleaks：優先吃 GITLEAKS_BIN，否則用 PATH 上的 gitleaks。 */
export function resolveGitleaks(env) {
  const override = env.GITLEAKS_BIN;
  if (override !== undefined && override !== "") {
    if (!existsSync(override)) {
      return { ok: false, reason: `GITLEAKS_BIN 指到的檔案不存在：${override}` };
    }
    return { ok: true, bin: override };
  }
  // 不經過 shell 直接探測（Windows 上也會沿 PATH 找 gitleaks.exe）
  const probe = spawnSync("gitleaks", ["version"], { shell: false, stdio: "ignore" });
  if (probe.error !== undefined || probe.status !== 0) {
    return { ok: false, reason: "PATH 上找不到 gitleaks 執行檔" };
  }
  return { ok: true, bin: "gitleaks" };
}

/**
 * 組出掃描指令（純函式，方便單元測試）。
 * 白話：不經過 shell、參數用陣列原樣傳遞——就算執行檔或 repo 路徑含空白、
 * &、; 這類 shell 中繼字元，也只會被當成「一個完整參數」，不會被拆開執行
 *（gitleaks 不需要 shell 展開，直接 spawn 最安全）。
 * cwd 固定在 repo 根：worktree 設定檔的 [extend] 相對路徑是以工作目錄解析的。
 */
export function buildScanCommand(root, bin) {
  return {
    bin,
    args: [
      "dir", root, // dir 模式掃工作樹（含未 commit 的改動）
      "--config", path.join(root, "tools", "secret-scan", "gitleaks-worktree.toml"),
      "--no-banner",
      "--redact", // 終端輸出把秘密本體塗黑，避免掃描本身變成外洩點
      "--exit-code", "1",
    ],
    options: { shell: false, stdio: "inherit", cwd: root },
  };
}

/** 印白話安裝指引（找不到工具時）。 */
function printInstallGuide(reason) {
  console.error(`[scan:secrets] 無法執行秘密掃描：${reason}`);
  console.error("");
  console.error("請先安裝 gitleaks（秘密掃描工具），任選一種方式：");
  console.error("  1. Windows：winget install Gitleaks.Gitleaks");
  console.error("  2. macOS：brew install gitleaks");
  console.error("  3. 直接下載執行檔：https://github.com/gitleaks/gitleaks/releases");
  console.error("     下載後可設環境變數 GITLEAKS_BIN=<執行檔完整路徑> 再重跑。");
  console.error("");
  console.error("安裝完成後重跑：npm run scan:secrets");
}

function main() {
  const resolved = resolveGitleaks(process.env);
  if (!resolved.ok) {
    printInstallGuide(resolved.reason);
    process.exit(1); // fail-closed：工具不在就是失敗，不能假裝通過
  }
  const cmd = buildScanCommand(repoRoot, resolved.bin);
  const run = spawnSync(cmd.bin, cmd.args, cmd.options);
  if (run.error !== undefined) {
    console.error(`[scan:secrets] gitleaks 啟動失敗：${run.error.message}`);
    process.exit(1);
  }
  process.exit(run.status === null ? 1 : run.status);
}

// 只有「直接執行本檔」才跑掃描；被測試 import 時不產生副作用。
const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
