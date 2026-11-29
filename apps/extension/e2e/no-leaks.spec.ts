import { expect, test } from "./fixtures";
import { configureServer, createUserWithLogin, openPopup } from "./helpers";

test("chrome.storage never holds plaintext; session is empty after lock", async ({
  context,
  extensionId,
}) => {
  const secret = "leak-check-secret-ext-7";
  const user = await createUserWithLogin({
    logins: [
      {
        name: "Утечка",
        username: "leak",
        password: secret,
        uri: "http://login.a.localhost:18790",
        match: "domain",
      },
    ],
  });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup.getByRole("button", { name: /Утечка/ }).click();
  await popup.getByRole("button", { name: "Показать" }).click();
  await expect(popup.getByText(secret)).toBeVisible();

  const dump = await popup.evaluate(async () =>
    JSON.stringify({
      local: await chrome.storage.local.get(null),
      session: await chrome.storage.session.get(null),
    }),
  );
  expect(dump).not.toContain(secret);
  expect(dump).not.toContain(user.password);
  expect(dump).not.toContain("Утечка");
  expect(JSON.parse(dump).session.keys).toBeDefined();

  await popup.getByRole("button", { name: "Назад" }).click();
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  expect(await popup.evaluate(() => chrome.storage.session.get(null))).toEqual({});
});
