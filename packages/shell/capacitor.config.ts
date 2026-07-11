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
  // android/ 原生專案骨架已用 `npx cap add android` 生成（X-02，2026-07-11），外掛四件
  // （filesystem／share／speech-recognition／secure-storage）已由 cap sync 接線；
  // AndroidManifest.xml 補了 RECORD_AUDIO 權限與 RecognitionService queries。
  // 本機沒有 Android SDK：gradle 編譯證據交給 CI（X-05）；真機驗收（含 SSE 串流煙霧、
  // zh-TW 語音需裝置具 Google 語音服務）見 owner-checklist Android 段。
  android: {},
  ios: {
    // Keychain 存取層級與外掛選型見 design-2026-07-10/03-architecture.md §9、§6.1；
    // 實際外掛設定隨 T-20 KeyVault 落地。
    //
    // 語音輸入（T-27）：@capacitor-community/speech-recognition 需要在
    // ios/App/App/Info.plist 補兩條權限描述（Windows 上動不了 Xcode 專案，
    // 真機階段在 macOS 照抄）：
    //   <key>NSSpeechRecognitionUsageDescription</key>
    //   <string>把你說的話即時轉成文字，只在你按住說話時啟用。</string>
    //   <key>NSMicrophoneUsageDescription</key>
    //   <string>按住說話需要使用麥克風。</string>
    // 完整真機驗收步驟見 docs/devplan-app-v1/spike-notes.md §9。
  },
};

export default config;
