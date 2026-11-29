import { parseTotpSecret, totpNow } from "@pm/vault";
import { expect, settleIdle, test } from "./fixtures";
import {
  configureServer,
  createUserWithLogin,
  nextTotpStepStart,
  openPopup,
  setProxy,
  tabIdOf,
} from "./helpers";

// a reset connection takes Chromium on Windows ~20 s to report, and each unlock attempt waits for it
const OFFLINE = 45_000;
const LOGIN = "http://login.a.localhost:18790/login.html";

async function signIn(popup: import("@playwright/test").Page, email: string, password: string) {
  await popup.getByLabel("Email").fill(email);
  await popup.getByLabel("Мастер-пароль").fill(password);
  await popup.getByRole("button", { name: "Войти" }).click();
}

test("the hotkey path fills a single match directly", async ({ context, extensionId, worker }) => {
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Сайт A",
        username: "hot",
        password: "hotkey-secret-1",
        uri: "http://login.a.localhost:18790",
        match: "host",
      },
    ],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const popup = await openPopup(context, extensionId, await tabIdOf(worker, LOGIN));
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("list", { name: "Этот сайт" })).toBeVisible();
  await popup.close();
  await site.bringToFront();
  // Playwright cannot press extension commands, so the command handler's target is called directly
  await worker.evaluate(() =>
    (self as unknown as { pmFillActiveTab: () => Promise<void> }).pmFillActiveTab(),
  );
  await expect(site.locator("#password")).toHaveValue("hotkey-secret-1");
});

test("signs in with a TOTP code", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({ logins: [], totp: true });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  // a failed sign-in first: its error must not leak into the 2FA view
  await signIn(popup, user.email, "not the password");
  await expect(popup.getByRole("alert")).toBeVisible();
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await expect(popup.getByRole("heading", { name: "Второй фактор" })).toBeVisible();
  await expect(popup.getByRole("alert")).toHaveCount(0);
  // the confirm step already used the current code; the server refuses replays within a step
  const { code } = await totpNow(
    parseTotpSecret(user.totpSecret ?? ""),
    await nextTotpStepStart(user.totpConfirmedAt ?? Date.now()),
  );
  await popup.getByLabel("Код", { exact: true }).fill(code);
  await popup.getByRole("button", { name: "Подтвердить" }).click();
  await expect(popup.getByText("Хранилище пусто")).toBeVisible();
});

test("a pending 2FA sign-in survives 40 s on the code form", async ({ context, extensionId }) => {
  test.setTimeout(180_000);
  const user = await createUserWithLogin({ logins: [], totp: true });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("heading", { name: "Второй фактор" })).toBeVisible();
  // the popup pings every 20 s; an idle worker would suspend and lose the challenge
  await popup.waitForTimeout(40_000);
  const { code } = await totpNow(
    parseTotpSecret(user.totpSecret ?? ""),
    await nextTotpStepStart(user.totpConfirmedAt ?? Date.now()),
  );
  await popup.getByLabel("Код", { exact: true }).fill(code);
  await popup.getByRole("button", { name: "Подтвердить" }).click();
  await expect(popup.getByText("Хранилище пусто")).toBeVisible();
});

test("stays unlocked after the worker is stopped; lock clears session keys", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Переживёт",
        username: "u",
        password: "restart-secret-1",
        uri: "http://login.a.localhost:18790",
        match: "domain",
      },
    ],
  });
  const settings = await context.newPage();
  await configureServer(settings, extensionId);
  let popup = await openPopup(context, extensionId);
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("button", { name: /Переживёт/ })).toBeVisible();
  const cdp = await context.newCDPSession(settings);
  await cdp.send("ServiceWorker.enable");
  await worker.evaluate(() => {
    (self as unknown as { __pmMarker: number }).__pmMarker = 1;
  });
  await popup.close();
  // Playwright keeps the stale Worker object, so the stop is proven by the protocol's own event
  const stopped = new Promise<void>((resolve) => {
    cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      if (versions.some((v) => v.runningStatus === "stopped")) resolve();
    });
  });
  await cdp.send("ServiceWorker.stopAllWorkers");
  await stopped;
  // opening the popup wakes a fresh worker; Playwright reuses the same Worker handle for it
  popup = await openPopup(context, extensionId);
  expect(
    await worker.evaluate(() => (self as unknown as { __pmMarker?: number }).__pmMarker),
  ).toBeUndefined();
  await settleIdle(worker);
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toHaveCount(0);
  await expect(popup.getByLabel("Мастер-пароль")).toHaveCount(0);
  await expect(popup.getByRole("button", { name: /Переживёт/ })).toBeVisible();
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  const session = await popup.evaluate(() => chrome.storage.session.get(null));
  expect(session).toEqual({});
});

test("unlocks from the cache offline and still fills", async ({ context, extensionId, worker }) => {
  test.setTimeout(150_000);
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Офлайн",
        username: "off",
        password: "offline-secret-1",
        uri: "http://login.a.localhost:18790",
        match: "domain",
      },
    ],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const tabId = await tabIdOf(worker, LOGIN);
  const popup = await openPopup(context, extensionId, tabId);
  await signIn(popup, user.email, user.password);
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await setProxy(false);
  try {
    await popup.getByLabel("Мастер-пароль").fill("not the password");
    await popup.getByRole("button", { name: "Разблокировать" }).click();
    await expect(popup.getByRole("alert")).toHaveText("Неверный мастер-пароль", {
      timeout: OFFLINE,
    });
    await popup.getByLabel("Мастер-пароль").fill(user.password);
    await popup.getByRole("button", { name: "Разблокировать" }).click();
    await expect(popup.getByText("Нет связи с сервером — показаны данные из кэша")).toBeVisible({
      timeout: OFFLINE,
    });
    await popup
      .getByRole("list", { name: "Этот сайт" })
      .getByRole("button", { name: "Заполнить" })
      .click();
    await expect(site.locator("#password")).toHaveValue("offline-secret-1");
  } finally {
    await setProxy(true);
  }
});

test("an idle lock during a pending 2FA sign-in leaves the sign-in alone", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({ logins: [], totp: true });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("heading", { name: "Второй фактор" })).toBeVisible();
  // Chrome cannot fire chrome.idle.onStateChanged from a test; the listener's body is exposed
  await worker.evaluate(() =>
    (self as unknown as { pmIdleLock: () => Promise<void> }).pmIdleLock(),
  );
  const { code } = await totpNow(
    parseTotpSecret(user.totpSecret ?? ""),
    await nextTotpStepStart(user.totpConfirmedAt ?? Date.now()),
  );
  await popup.getByLabel("Код", { exact: true }).fill(code);
  await popup.getByRole("button", { name: "Подтвердить" }).click();
  await expect(popup.getByText("Хранилище пусто")).toBeVisible();
  await expect(popup.getByText("Сессия завершена")).toHaveCount(0);
});
