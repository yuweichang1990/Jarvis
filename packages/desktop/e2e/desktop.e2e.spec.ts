// X-03 煙霧測試（Playwright _electron，全真：真 Electron、真 Node fs、真 safeStorage）：
//   1. 開窗載入 app dist、e2e seam 走一輪對談（預錄腳本，零網路零金鑰）；
//   2. 卷宗真的落到暫存資料夾（session.json 出現在 <tmp>/jarvis/dossiers/design-session/.design/）；
//   3. 金鑰經橋的 safeStorage 存取往返；
//   4. 安全基線可觀察面：渲染端無 Node 能力（require/process 不存在）。
import { _electron as electron, expect, test } from "playwright/test";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";

const MAIN = path.join(__dirname, "..", "dist", "main.js");

const TURNS = [
  {
    signals: {
      phase: "intent_open",
      intentCategory: "who_or_pain",
      axisMaturity: { problemAndAudience: 0.3, userFlow: 0.2, businessValue: 0.2 },
    },
    reply: "先聊聊：這個 app 是給誰用的？",
  },
];

test("桌面殼煙霧：開窗、一輪對談、卷宗真落盤、金鑰 DPAPI 往返、渲染端無 Node", async () => {
  const rootBase = mkdtempSync(path.join(tmpdir(), "jarvis-desktop-root-"));
  const userData = mkdtempSync(path.join(tmpdir(), "jarvis-desktop-userdata-"));
  const app = await electron.launch({
    args: [MAIN],
    env: {
      ...process.env,
      JARVIS_E2E_TURNS: JSON.stringify({ turns: TURNS }),
      JARVIS_DESKTOP_ROOT: rootBase,
      JARVIS_DESKTOP_USERDATA: userData,
    },
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByTestId("app-shell")).toBeVisible({ timeout: 60_000 });

    // 安全基線可觀察面：sandbox＋contextIsolation 下渲染端不該有 Node 能力
    const nodeLeak = await page.evaluate(() => ({
      hasRequire: typeof (window as { require?: unknown }).require !== "undefined",
      hasProcess: typeof (window as { process?: unknown }).process !== "undefined",
    }));
    expect(nodeLeak).toEqual({ hasRequire: false, hasProcess: false });

    // 一輪對談（e2e seam 預錄腳本；橋的檔案面在背後承接卷宗落盤）
    const input = page.getByPlaceholder("說說你的想法…");
    await input.fill("我想做一個記帳 app");
    await input.press("Enter");
    await expect(page.getByText("先聊聊：這個 app 是給誰用的？")).toBeVisible({ timeout: 30_000 });

    // 卷宗真的落在真檔案系統（O-1：在挑選資料夾下自建 jarvis 子資料夾當根）
    const sessionAbs = path.join(rootBase, "jarvis", "dossiers", "design-session", ".design", "session.json");
    await expect
      .poll(() => existsSync(sessionAbs), { timeout: 30_000, message: `等待 ${sessionAbs}` })
      .toBe(true);
    const session = JSON.parse(readFileSync(sessionAbs, "utf8")) as { phase?: string };
    expect(typeof session.phase).toBe("string");

    // 金鑰面：safeStorage（DPAPI）存取往返（用非 sk-ant 格式的測試材料）
    const roundtrip = await page.evaluate(async () => {
      const bridge = (window as unknown as {
        jarvisDesktop: {
          secureStore: {
            save(v: string): Promise<{ ok: boolean }>;
            load(): Promise<{ ok: true; value: string | null } | { ok: false; code: string }>;
            remove(): Promise<{ ok: boolean }>;
          };
        };
      }).jarvisDesktop;
      const saved = await bridge.secureStore.save("desktop-smoke-key-material");
      const loaded = await bridge.secureStore.load();
      const removed = await bridge.secureStore.remove();
      const afterRemove = await bridge.secureStore.load();
      return { saved, loaded, removed, afterRemove };
    });
    expect(roundtrip.saved).toMatchObject({ ok: true });
    expect(roundtrip.loaded).toEqual({ ok: true, value: "desktop-smoke-key-material" });
    expect(roundtrip.removed).toMatchObject({ ok: true });
    expect(roundtrip.afterRemove).toEqual({ ok: true, value: null });
  } finally {
    await app.close();
    rmSync(rootBase, { recursive: true, force: true });
    rmSync(userData, { recursive: true, force: true });
  }
});
