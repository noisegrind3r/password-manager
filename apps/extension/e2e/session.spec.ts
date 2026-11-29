import { parseTotpSecret, totpNow } from "@pm/vault";
import { expect, test } from "./fixtures";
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

test("stays unlocked after the worker is stopped; lock clears session keys", async ({
  context,
  extensionId,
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
  await cdp.send("ServiceWorker.stopAllWorkers");
  await popup.close();
  popup = await openPopup(context, extensionId);
  await expect(popup.getByRole("button", { name: /Переживёт/ })).toBeVisible();
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  const session = await popup.evaluate(() => chrome.storage.session.get(null));
  expect(session).toEqual({});
});

test("unlocks from the cache offline and still fills", async ({ context, extensionId, worker }) => {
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
