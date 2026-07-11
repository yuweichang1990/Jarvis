// X-01：web 插頭（browserFs）跑 fs port 合約——一般（覆蓋）與嚴格（不覆蓋）兩模式。
// Wave B 的 capacitor 假件與 desktop 橋假件會用同一套 describeFsPortContract 掛進來。
import { createBrowserFs } from "../../src/app-shell/browserFs";
import { describeFsPortContract } from "./fsPortContract";

describeFsPortContract("browserFs（一般模式：rename 覆蓋）", () => createBrowserFs(), {
  strictRename: false,
});

describeFsPortContract("browserFs（嚴格模式：rename 不覆蓋）", () => createBrowserFs({ strictRename: true }), {
  strictRename: true,
});
