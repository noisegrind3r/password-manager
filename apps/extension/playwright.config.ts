import { defineConfig } from "@playwright/test";
import { CONTROL_PORT, SITES_PORT } from "./e2e/ports";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  webServer: [
    {
      command: "pnpm exec tsx ../web/e2e/backend.ts",
      url: `http://127.0.0.1:${CONTROL_PORT}/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
    },
    {
      command: "pnpm exec tsx e2e/sites.ts",
      url: `http://127.0.0.1:${SITES_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
