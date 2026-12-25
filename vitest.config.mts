import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // サーバーの処理をテストから直接呼べるようにする（ブラウザに渡さないための目印なので、中身は空でよい）
      "server-only": path.resolve(import.meta.dirname, "tests/server/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/db/**/*.test.ts", "tests/server/**/*.test.ts"],
    // DB のテストは同じローカルの Supabase を使うので、ファイルを順に実行する
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
