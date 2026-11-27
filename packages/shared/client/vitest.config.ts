import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    fileParallelism: false, // all files share one PostgreSQL database
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
