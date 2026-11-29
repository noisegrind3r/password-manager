import type { BrowserContext, Page, Worker } from "@playwright/test";
import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { initCrypto } from "@pm/crypto";
import { parseTotpSecret, totpNow } from "@pm/vault";
import { API_PORT, CONTROL_PORT, PROXY_PORT, SITES_PORT } from "./ports";

export const SERVER_URL = `http://localhost:${PROXY_PORT}`;
const API_BASE = `http://127.0.0.1:${API_PORT}/api/v1`;
const PASSWORD = "Correct-Horse-Battery-Staple-2026";
let counter = 0;

export type SeedLogin = {
  name: string;
  username: string;
  password: string;
  uri: string;
  match?: "domain" | "host" | "exact";
  totp?: string;
};

export type CreatedUser = {
  email: string;
  password: string;
  totpSecret?: string;
  /** The `Date.now()` used for the confirming code. */
  totpConfirmedAt?: number;
};

async function invite(): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${CONTROL_PORT}/invite`, { method: "POST" });
  if (!response.ok) throw new Error(`invite failed: ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

/** Registers a user straight against the API from Node, seeds logins, optionally enables TOTP. */
export async function createUserWithLogin(
  opts: { logins?: SeedLogin[]; totp?: boolean; password?: string } = {},
): Promise<CreatedUser> {
  await initCrypto();
  const email = `ext-${Date.now()}-${counter++}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const password = opts.password ?? PASSWORD;
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: API_BASE, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, autoLock: false, syncIntervalMs: 0 });
  await auth.register(email, password, await invite());
  const result = await store.signIn(email, password, { name: "E2E seed", type: "web" });
  if (result.status !== "ok") throw new Error("unexpected second factor while seeding");
  for (const login of opts.logins ?? []) {
    await store.createItem({
      schemaVersion: 1,
      type: "login",
      name: login.name,
      favorite: false,
      login: {
        username: login.username,
        password: login.password,
        uris: [{ uri: login.uri, match: login.match ?? "domain" }],
        ...(login.totp ? { totp: login.totp } : {}),
      },
      passwordHistory: [],
    });
  }
  const user: CreatedUser = { email, password };
  if (opts.totp) {
    const { secret } = await api.totpSetup();
    const confirmedAt = Date.now();
    const { code } = await totpNow(parseTotpSecret(secret), confirmedAt);
    await api.totpConfirm(code);
    user.totpSecret = secret;
    user.totpConfirmedAt = confirmedAt;
  }
  await store.signOut();
  return user;
}

/** Waits for the 30 s TOTP step after the one containing `afterMs` (the server refuses replays). */
export async function nextTotpStepStart(afterMs: number): Promise<number> {
  const target = (Math.floor(afterMs / 30_000) + 1) * 30_000;
  while (Date.now() < target) await new Promise((r) => setTimeout(r, 250));
  return Date.now();
}

export async function configureServer(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.getByLabel("Адрес сервера").fill(SERVER_URL);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("status").filter({ hasText: "Адрес сервера сохранён" }).waitFor();
}

export async function openPopup(
  context: BrowserContext,
  extensionId: string,
  tabId?: number,
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(
    `chrome-extension://${extensionId}/popup.html${tabId === undefined ? "" : `?tab=${tabId}`}`,
  );
  return page;
}

/** Runs chrome.tabs.query in the service worker (the popup tab itself must not be the target). */
export async function tabIdOf(worker: Worker, url: string): Promise<number> {
  const id = await worker.evaluate(async (target) => {
    const tabs = await chrome.tabs.query({});
    return tabs.find((tab) => tab.url === target)?.id ?? null;
  }, url);
  if (id === null) throw new Error(`no tab for ${url}`);
  return id;
}

/** The API proxy on the sites server: off resets every connection until it is switched on. */
export async function setProxy(on: boolean): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${SITES_PORT}/proxy/${on ? "on" : "off"}`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(`proxy switch failed: ${response.status}`);
}
