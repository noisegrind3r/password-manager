import { defineConfig, devices } from "@playwright/test";
import { API_PORT, CONTROL_PORT, WEB_PORT } from "./e2e/ports";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm exec tsx e2e/backend.ts",
      url: `http://127.0.0.1:${CONTROL_PORT}/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
    },
    {
      command: "node e2e/clean-vite-lock.mjs && pnpm exec vite build && pnpm exec vite preview",
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { PM_API_URL: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
