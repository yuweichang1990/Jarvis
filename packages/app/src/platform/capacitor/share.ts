// capacitor 插頭：系統分享面板轉接（X-02，規劃 §4.9）。
// @capacitor/share 的形狀與 platform/types 鏡像一致，這層是純直通；
// 真外掛 import 集中在 index.ts 邊緣，本檔吃結構相符的外掛物件（假件可全覆蓋）。
import type { CanShareResult, ShareOptions, SharePortLike, ShareResult } from "../types";

/** @capacitor/share 外掛的最小結構視圖（鏡像，僅列用到的兩法）。 */
export interface CapacitorSharePluginLike {
  canShare(): Promise<CanShareResult>;
  share(options: ShareOptions): Promise<ShareResult>;
}

export function createCapacitorShare(plugin: CapacitorSharePluginLike): SharePortLike {
  return {
    canShare: () => plugin.canShare(),
    share: (options) => plugin.share(options),
  };
}
