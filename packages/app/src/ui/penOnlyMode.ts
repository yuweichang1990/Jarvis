// pen-only 模式設定解析與「人動筆」判定（T-22）。
//
// 白話：iPad 上「只有筆能畫、手指只負責移動與縮放」這件事有兩種做法（任務卡的兩案，
// T-06 真機擇一結論未出，兩案都先接、由設定切換）：
//   方案 a（builtin）：用 Excalidraw 內建的 penMode，開了它自己就只認筆。
//   方案 b（host）  ：由宿主在事件最前面攔截，非筆的落墨事件擋掉、多指手勢放行。
// 這支純函式把「開關 × 方案」映成「宿主到底要做哪件事」，並保證兩案絕不同時生效
// （對應 spike 的互搶警告）。全部是同輸入必同輸出的純函式，好寫單元測試。

/** 兩案：方案 a＝內建 penMode；方案 b＝宿主攔截。 */
export type PenOnlyApproach = "builtin" | "host";

export interface PenOnlyConfig {
  /** pen-only 是否開啟（關掉手指就能自由落墨，無障礙退路）。 */
  enabled: boolean;
  /** 用哪一案；預設方案 a（結論出來後於此收斂）。 */
  approach: PenOnlyApproach;
}

/** 預設：開啟 pen-only、走方案 a（內建 penMode）。 */
export const DEFAULT_PEN_ONLY: PenOnlyConfig = { enabled: true, approach: "builtin" };

/** 設定解析結果：宿主要不要開內建 penMode、要不要掛宿主攔截。 */
export interface PenOnlyResolution {
  /** 方案 a：seed Excalidraw 內建 penMode。 */
  builtinPenMode: boolean;
  /** 方案 b：掛上 capture 階段的宿主攔截器。 */
  hostInterception: boolean;
}

/**
 * 把設定映成宿主動作。互斥由建構保證：開啟時剛好一案生效、關閉時兩案皆不生效。
 * 非法 approach（非 builtin／host）走 fail-closed——退方案 a：保住 pen-only 的防手掌，
 * 比退成「兩案皆關、手指亂畫」安全（寧可多擋、不可少擋）。
 */
export function resolvePenOnly(config: PenOnlyConfig): PenOnlyResolution {
  if (!config.enabled) return { builtinPenMode: false, hostInterception: false };
  if (config.approach === "host") return { builtinPenMode: false, hostInterception: true };
  return { builtinPenMode: true, hostInterception: false };
}

/**
 * 判定一次落墨是否代表「人要接手畫」——是的話就該讓 AI 停筆（發中斷訊號）。
 * 筆與滑鼠一律算（人在畫）；手指只有在 pen-only 關閉時才算落墨（開啟時手指是平移縮放，
 * 不是畫）；未知指標型別比照手指保守處理。這裡只看「誰在碰」，不看意圖。
 */
export function isHumanInkStart(pointerType: string, penOnlyEnabled: boolean): boolean {
  if (pointerType === "pen") return true;
  if (pointerType === "mouse") return true;
  return !penOnlyEnabled;
}
