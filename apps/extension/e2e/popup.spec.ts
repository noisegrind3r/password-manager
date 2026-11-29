import { expect, test } from "./fixtures";
import {
  configureServer,
  createUserWithLogin,
  openPopup,
  signInViaPopup,
  tabIdOf,
} from "./helpers";

const LOGIN = "http://login.a.localhost:18790/login.html";

test("first run: set the server, sign in, see this site's record and fill it", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Сайт A",
        username: "alice",
        password: "fill-secret-1",
        uri: "http://login.a.localhost:18790",
        match: "domain",
      },
    ],
  });
  const settings = await context.newPage();
  await configureServer(settings, extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const tabId = await tabIdOf(worker, LOGIN);

  const popup = await openPopup(context, extensionId, tabId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  const thisSite = popup.getByRole("list", { name: "Этот сайт" });
  await expect(thisSite.getByRole("button", { name: /Сайт A/ })).toBeVisible();

  await thisSite.getByRole("button", { name: "Заполнить" }).click();
  await expect(popup.getByRole("status")).toHaveText("Заполнено");
  await expect(site.locator("#username")).toHaveValue("alice");
  await expect(site.locator("#password")).toHaveValue("fill-secret-1");
  expect(
    await site.evaluate(() => (window as unknown as { inputEvents: number }).inputEvents),
  ).toBeGreaterThan(0);
});

test("the popup generator shows a password at once", async ({ context, extensionId }) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  const popup = await openPopup(context, extensionId);
  await popup.getByRole("button", { name: "Генератор" }).click();
  await expect(popup.getByRole("button", { name: "Копировать" })).toBeEnabled();
  const preview = popup.locator("p.font-mono").first();
  await expect(preview).toHaveText(/^\S{20,}$/);
});

test("a cross-origin iframe never receives credentials", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Сайт A",
        username: "alice",
        password: "frame-secret-1",
        uri: "http://login.a.localhost:18790",
        match: "domain",
      },
    ],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  const frameUrl = "http://login.a.localhost:18790/frame.html";
  await site.goto(frameUrl);
  const popup = await openPopup(context, extensionId, await tabIdOf(worker, frameUrl));
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup
    .getByRole("list", { name: "Этот сайт" })
    .getByRole("button", { name: "Заполнить" })
    .click();
  await expect(popup.getByRole("status")).toHaveText(
    "Страница не соответствует сайту записи — заполнение отменено",
  );
  const frame = site.frameLocator("iframe");
  await expect(frame.locator("#password")).toHaveValue("");
});

test("a wrong master password keeps the unlock form and shows the error", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({
    logins: [
      { name: "Сайт A", username: "alice", password: "p-1", uri: "http://login.a.localhost:18790" },
    ],
  });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill("definitely-the-wrong-password");
  await popup.getByRole("button", { name: "Войти" }).click();
  await expect(popup.getByRole("alert")).toHaveText("Неверный мастер-пароль");
  await expect(popup.getByRole("button", { name: "Войти" })).toBeVisible();

  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await expect(popup.getByRole("list", { name: "Все записи" })).toBeVisible();

  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await popup.getByLabel("Мастер-пароль").fill("another-wrong-password");
  await popup.getByRole("button", { name: "Разблокировать" }).click();
  await expect(popup.getByRole("alert")).toHaveText("Неверный мастер-пароль");
  await expect(popup.getByRole("button", { name: "Разблокировать" })).toBeVisible();
});
