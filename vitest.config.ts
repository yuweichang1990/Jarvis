import { defineConfig } from "vitest/config";

// 這份設定只管根目錄的架構防線測試（tools/arch-guardrails）；
// 三個 packages 各自的單元測試用各自的 vitest.config，不靠這份根設定跑。
export default defineConfig({
  test: {
    include: ["tools/arch-guardrails/**/*.test.ts"],
  },
});
