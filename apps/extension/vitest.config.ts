import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          include: ["test/**/*.test.ts"],
          exclude: ["test/server/**", "test/page/**", "test/content/**", "test/inline/**"],
          environment: "node",
        },
      },
      {
        test: {
          name: "browser",
          include: [
            "test/page/**/*.test.ts",
            "test/content/**/*.test.ts",
            "test/inline/**/*.test.ts",
          ],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      {
        test: {
          name: "server",
          include: ["test/server/**/*.test.ts"],
          environment: "node",
          globalSetup: ["./test/server/global-setup.ts"],
          setupFiles: ["./test/server/setup.ts"],
          fileParallelism: false, // all files share one PostgreSQL database
          testTimeout: 60_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
});
