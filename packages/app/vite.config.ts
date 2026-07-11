/// <reference types="vitest/config" />
import { defineConfig, searchForWorkspaceRoot } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // 相對資產路徑（X-01，審查 H3）：讓建置產物在 file://（Electron 桌面殼）與
  // capacitor:// 下都載得起來；瀏覽器與 e2e（vite preview）對相對 base 無感。
  base: "./",
  plugins: [react()],
  // 組裝層（T-25）以 import.meta.glob 靜態載入 repo 根的共用 assets/（兩形態同一份
  // 資料資產，FR-28）；dev server 預設只准讀套件目錄內，這裡放行到 workspace 根。
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd())] } },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    // @excalidraw/excalidraw 的 dist 內含 JSON import，node 原生 ESM 載入會因缺
    // import attribute 而失敗；交給 Vite 轉譯（inline）後單元測試即可直接使用
    // convertToExcalidrawElements 等純資料 API（合約測試靠這條跑真件）。
    server: { deps: { inline: ["@excalidraw/excalidraw"] } },
  },
});
