import { defineConfig } from "vitest/config";

// 這份設定管根目錄的防線測試：架構紀律（tools/arch-guardrails）與秘密掃描守門（tools/secret-scan）；
// 三個 packages 各自的單元測試用各自的 vitest.config，不靠這份根設定跑。
export default defineConfig({
  test: {
    include: ["tools/arch-guardrails/**/*.test.ts", "tools/secret-scan/**/*.test.ts"],
  },
});
