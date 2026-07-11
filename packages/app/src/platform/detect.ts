// 平台偵測（X-01，規劃 §4.1）。鐵律：本檔零 import、只讀 window 全域——
// 守門規則 (e) 禁止 platform/capacitor/ 之外 import @capacitor/*，所以這裡讀的是
// 原生殼在執行期注入的 window.Capacitor 全域；window.jarvisDesktop 是 Electron
// preload 注入的橋（守門規則 (f) 允許本檔出現這個識別字）。
// 為了可測，接受注入的 win 物件；不給就讀 globalThis。

export type JarvisPlatform = "web" | "ios" | "android" | "windows";

interface DetectSources {
  jarvisDesktop?: unknown;
  Capacitor?: { getPlatform?: () => string };
}

export function detectPlatform(win?: unknown): JarvisPlatform {
  const w = (win ?? globalThis) as DetectSources;
  if (w.jarvisDesktop !== undefined && w.jarvisDesktop !== null) return "windows";
  const cap = w.Capacitor;
  if (cap !== undefined && typeof cap.getPlatform === "function") {
    const p = cap.getPlatform();
    if (p === "ios") return "ios";
    if (p === "android") return "android";
  }
  return "web";
}
