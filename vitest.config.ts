import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
  // every DB test file resets the shared database, so run files one at a time
  test: { testTimeout: 30000, hookTimeout: 60000, fileParallelism: false },
});
