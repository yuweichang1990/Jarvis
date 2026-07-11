// 平台移植層唯一出口（X-01，規劃 §4.1）。組裝點（app-shell）只准呼叫這裡的
// resolvePlatformServices()；三分支接線在 Wave A 一次寫死凍結，Wave B 各卡只填
// 自己子目錄的實作（守門規則 (h) 把「誰能 import 平台實作」鎖在本檔與測試）。
import { detectPlatform } from "./detect";
import type { PlatformServices } from "./types";
import { createWebPlatformServices } from "./web";
import { createCapacitorPlatformServices } from "./capacitor";
import { createDesktopPlatformServices } from "./desktop";

export type { JarvisPlatform } from "./detect";
export type {
  Directory,
  Encoding,
  JarvisFs,
  KeyStorageLike,
  PlatformCaps,
  PlatformServices,
  SharePortLike,
  SpeechPluginLike,
} from "./types";
export { JARVIS_DIRECTORY_DOCUMENTS, JARVIS_ENCODING_UTF8 } from "./types";
export { detectPlatform } from "./detect";

/** 偵測目前平台並交出對應的一組插頭。win 參數僅供測試注入假全域。 */
export function resolvePlatformServices(win?: unknown): PlatformServices {
  const platform = detectPlatform(win);
  if (platform === "windows") return createDesktopPlatformServices();
  if (platform === "ios" || platform === "android") return createCapacitorPlatformServices(platform);
  return createWebPlatformServices();
}
