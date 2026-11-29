import { fileURLToPath } from "node:url";
import { type BrowserContext, test as base, chromium, expect, type Worker } from "@playwright/test";

export { expect };

const DIST = fileURLToPath(new URL("../dist", import.meta.url));

/**
 * chrome.idle reports the machine's real state (a locked screen, an unattended desktop) about a
 * second after the worker starts, and the extension locks the vault on it. Let that startup event
 * pass before the test acts, or it can land in the middle of a sign-in.
 */
export async function settleIdle(worker: Worker): Promise<void> {
  await worker.evaluate(async () => {
    if ((await chrome.idle.queryState(15)) === "active") return;
    await new Promise<void>((resolve) => {
      const done = () => {
        chrome.idle.onStateChanged.removeListener(done);
        setTimeout(resolve, 500);
      };
      chrome.idle.onStateChanged.addListener(done);
      setTimeout(done, 5000);
    });
  });
}

type Fixtures = { extensionId: string; worker: Worker; consoleErrors: string[] };

/**
 * Chromium with the built extension loaded. Console errors on any page (extension pages and the
 * fixture sites) fail the test; "Failed to load resource" lines are ignored because HTTP error
 * statuses are part of normal flows.
 */
export const test = base.extend<Fixtures & { context: BrowserContext }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires the destructuring pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(context);
    await context.close();
  },
  worker: async ({ context }, use) => {
    const [existing] = context.serviceWorkers();
    const worker = existing ?? (await context.waitForEvent("serviceworker"));
    await settleIdle(worker);
    await use(worker);
  },
  extensionId: async ({ worker }, use) => {
    await use(new URL(worker.url()).host);
  },
  consoleErrors: [
    async ({ context }, use) => {
      const errors: string[] = [];
      // the context also relays console output of the service worker
      context.on("console", (message) => {
        if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
          errors.push(message.text());
        }
      });
      context.on("weberror", (error) => errors.push(`pageerror: ${error.error().message}`));
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],
});
