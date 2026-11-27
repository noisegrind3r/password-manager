import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false, // all files share one PostgreSQL database
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
