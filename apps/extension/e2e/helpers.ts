import type { BrowserContext, Frame, Page, Worker } from "@playwright/test";
import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { initCrypto } from "@pm/crypto";
import { parseTotpSecret, totpNow } from "@pm/vault";
import { API_PORT, CONTROL_PORT, PROXY_PORT, SITES_PORT } from "./ports";

export const SERVER_URL = `http://127.0.0.1:${PROXY_PORT}`;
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

/** Clicks inside the inline frame count only after it has been visibly on screen for 500 ms. */
const GUARD_SETTLE_MS = 800;

function findInline(page: Page): Frame | undefined {
  return page.frames().find((f) => f.url().includes("/inline.html"));
}

/**
 * The inline iframe of `page` (frames inside the closed shadow root are still listed by
 * Playwright), once its UI has rendered and the click guard has had time to accept clicks.
 */
export async function inlineFrame(page: Page): Promise<Frame> {
  const deadline = Date.now() + 15_000;
  let frame = findInline(page);
  while (!frame) {
    if (Date.now() > deadline) throw new Error("no inline frame appeared");
    await page.waitForTimeout(50);
    frame = findInline(page);
  }
  await frame.locator("#root > *").first().waitFor();
  await page.waitForTimeout(GUARD_SETTLE_MS);
  return frame;
}

/** Whether an inline iframe is in the page right now. */
export function hasInlineFrame(page: Page): boolean {
  return findInline(page) !== undefined;
}

/** Waits until the page has no inline iframe. */
export async function inlineFrameGone(page: Page, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (findInline(page)) {
    if (Date.now() > deadline) throw new Error("the inline frame is still open");
    await page.waitForTimeout(50);
  }
}

/** Sets the server on the options page, signs in through the popup and closes both. */
export async function signInViaPopup(
  context: BrowserContext,
  extensionId: string,
  user: CreatedUser,
): Promise<void> {
  const settings = await context.newPage();
  await configureServer(settings, extensionId);
  await settings.close();
  const popup = await openPopup(context, extensionId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup.getByRole("button", { name: "Заблокировать" }).waitFor();
  await popup.close();
}

/** Locks the vault through the popup and closes it. */
export async function lockViaPopup(context: BrowserContext, extensionId: string): Promise<void> {
  const popup = await openPopup(context, extensionId);
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await popup.getByRole("heading", { name: "Хранилище заблокировано" }).waitFor();
  await popup.close();
}

/**
 * Clicks a field's icon with a real mouse event at the icon's position (computed from the field
 * rect: right edge - 12 px, vertical centre). `target` may be a child frame of `page`.
 */
export async function clickIcon(
  page: Page,
  fieldSelector: string,
  target: Page | Frame = page,
): Promise<void> {
  const field = target.locator(fieldSelector);
  await field.waitFor();
  // the content script scans after document_idle; give it a moment to draw the icon
  await page.waitForTimeout(300);
  const rect = await field.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.right - 12, y: r.top + r.height / 2 };
  });
  let dx = 0;
  let dy = 0;
  if (target !== page) {
    const box = await (target as Frame).frameElement().then((el) => el.boundingBox());
    if (!box) throw new Error("the frame is not on screen");
    dx = box.x;
    dy = box.y;
  }
  await page.mouse.click(rect.x + dx, rect.y + dy);
}

export type ServerLogin = {
  name: string;
  username?: string;
  password?: string;
  uris: string[];
  history: string[];
};

/** Logins on the server for the user, decrypted in Node via a fresh VaultStore. */
export async function serverLogins(user: CreatedUser): Promise<ServerLogin[]> {
  await initCrypto();
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: API_BASE, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, autoLock: false, syncIntervalMs: 0 });
  const result = await store.signIn(user.email, user.password, { name: "E2E check", type: "web" });
  if (result.status !== "ok") throw new Error("unexpected second factor while checking");
  const snapshot = store.getSnapshot();
  if (snapshot.state !== "unlocked") throw new Error("the check store did not unlock");
  const logins = snapshot.items.flatMap((item) => {
    if (item.status !== "ok" || item.deletedAt !== null || item.payload.type !== "login") return [];
    const { payload } = item;
    return [
      {
        name: payload.name,
        ...(payload.login.username !== undefined ? { username: payload.login.username } : {}),
        ...(payload.login.password !== undefined ? { password: payload.login.password } : {}),
        uris: payload.login.uris.map((u) => u.uri),
        history: payload.passwordHistory.map((h) => h.password),
      },
    ];
  });
  await store.signOut();
  return logins;
}
