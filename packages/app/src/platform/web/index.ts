// web 插頭（X-01，規劃 §4.1）：瀏覽器（開發與試用入口）的一組平台服務。
// 檔案系統掛現有的 browserFs（記憶體假件，重開即消失——caps.realFileSystem 誠實標 false）；
// 金鑰掛現有的 WebCrypto 包裝 localStorage（比系統保險箱弱——caps.secureKeyStore 標 false，
// 設定頁警語照舊）；語音交給執行期的 pickSpeechPort 以 speechWindow 偵測 Web Speech。
import { createBrowserFs } from "../../app-shell/browserFs";
import { createWebCryptoLocalStorage } from "../../key-vault";
import type { PlatformCaps, PlatformServices } from "../types";

const WEB_CAPS: PlatformCaps = {
  realFileSystem: false,
  secureKeyStore: false,
  nativeVoice: false,
  share: false,
  revealInFolder: false,
};

export function createWebPlatformServices(): PlatformServices {
  return {
    platform: "web",
    fs: createBrowserFs(),
    keyStorage: createWebCryptoLocalStorage(),
    speechPlugin: null,
    speechWindow: typeof window === "undefined" ? null : window,
    share: null,
    revealInFolder: null,
    caps: WEB_CAPS,
  };
}
