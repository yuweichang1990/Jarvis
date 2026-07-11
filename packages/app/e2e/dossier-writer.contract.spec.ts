// T-18 落盤轉接層的真機半段（T-25 檢視後維持 skip，理由更新如下）。
// 單元層（test/dossier-writer.test.ts）已用假件鎖住兩階段 fail-closed、規範化序列化與
// 驗證未過整批不寫；這裡要收口的三件事全都綁定「真 Capacitor Filesystem 在 iOS 上的
// 行為」（Documents 沙盒、原生 rename 語意）：
//   1. commitPlan 真的把檔案寫進 app 文件沙盒且只在卷宗根之下（O-1）。
//   2. 兩階段 fail-closed 在真檔案系統上成立（尤其 rename 覆蓋既有檔的原生語意）。
//   3. 同景重存位元相同（FR-24）。
// T-25 的 Playwright 跑在桌機 chromium：瀏覽器裡的檔案系統是記憶體假件（app-shell/
// browserFs.ts），拿它驗這三件事只是把單元測試再跑一次、答不了「iOS 原生行為」這個
// 真正的問題——所以誠實維持 skip，留待真機階段（T-06 之後）在裝置上執行。
import { test, expect } from "playwright/test";

test.describe.skip("DossierWriter 落盤合約（真機專屬——桌機瀏覽器答不了 iOS 原生語意，留待裝置階段）", () => {
  test("commitPlan 寫進 Documents 沙盒且限制在卷宗根之下（O-1）", async () => {
    expect(true).toBe(true);
  });
  test("兩階段 fail-closed：中途失敗後卷宗不留暫存檔也不留半套內容", async () => {
    expect(true).toBe(true);
  });
  test("同景重存 diff 為零：場景檔位元相同（FR-24）", async () => {
    expect(true).toBe(true);
  });
});
