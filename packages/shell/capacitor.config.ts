import type { CapacitorConfig } from "@capacitor/cli";

// ios/ 原生專案骨架已用 `npx cap add ios` 生成（App.xcodeproj、App.xcworkspace、Podfile 等
// 齊全）；不要重跑 cap:add:ios，會覆蓋掉這份骨架。本機是 Windows，沒有 CocoaPods 也沒有
// Xcode，所以還缺兩步：`pod install`（CocoaPods 解出 Podfile 裡的原生依賴）與實際 Xcode
// 編譯驗證，這兩步都要在有 Xcode／CocoaPods 的 macOS 上跑（package.json 留了 cap:sync、
// cap:open:ios 兩個指令備用）。
const config: CapacitorConfig = {
  appId: "com.jarvis.designcompanion",
  appName: "jarvis",
  webDir: "../app/dist",
  ios: {
    // Keychain 存取層級與外掛選型見 design-2026-07-10/03-architecture.md §9、§6.1；
    // 實際外掛設定隨 T-20 KeyVault 落地。
  },
};

export default config;
