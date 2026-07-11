// X-03 keyless 傳輸探針（不進測試套件；手動跑一次記錄結果）。
// 目的：證明「Electron 渲染端直連 api.anthropic.com」的傳輸層通不通（ADR-15 已知風險）。
// 做法：在真渲染端 fetch 官方 API，用假材料（非 sk-ant 格式——守門規則 (c) 禁字面值）。
// 判讀：收到 HTTP 401（authentication_error）＝傳輸與 CORS 都通（錯的只是金鑰）；
//       fetch 直接丟 TypeError＝被 CORS 或網路擋下——啟動備援（主行程代理）評估。
// 用法：node packages/desktop/scripts/transport-probe.mjs（需先 build app 與 desktop）
import { _electron as electron } from "playwright";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MAIN = path.join(here, "..", "dist", "main.js");

const app = await electron.launch({ args: [MAIN] });
try {
  const page = await app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  const result = await page.evaluate(async () => {
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "invalid-probe-material",
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 1,
          messages: [{ role: "user", content: "ping" }],
        }),
      });
      const body = await res.text();
      return { kind: "http", status: res.status, body: body.slice(0, 200) };
    } catch (err) {
      return { kind: "thrown", error: String(err) };
    }
  });
  if (result.kind === "http" && (result.status === 401 || result.status === 400)) {
    console.log(`PROBE OK — 傳輸通（HTTP ${result.status}，API 有回應）：${result.body}`);
  } else if (result.kind === "http") {
    console.log(`PROBE 非預期狀態碼 HTTP ${result.status}：${result.body}`);
  } else {
    console.log(`PROBE FAILED — fetch 被擋（疑 CORS／網路）：${result.error}`);
  }
} finally {
  await app.close();
}
