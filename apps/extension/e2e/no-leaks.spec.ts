import { expect, test } from "./fixtures";
import {
  clickIcon,
  configureServer,
  createUserWithLogin,
  inlineFrame,
  inlineFrameGone,
  openPopup,
  serverLogins,
  signInViaPopup,
} from "./helpers";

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

test("the content script receives nothing from the vault", async ({
  context,
  extensionId,
  worker,
}) => {
  const seeded = { name: "Сайт A", username: "alice@a.test", password: "pw-A-1" };
  const saved = "S4ve-me!";
  const user = await createUserWithLogin({
    logins: [{ ...seeded, uri: "http://login.a.localhost:18790" }],
  });
  await signInViaPopup(context, extensionId, user);
  // every reply to a content script and every command sent to one is recorded from now on
  await worker.evaluate(() => {
    (self as unknown as { pmRecord: string[] | null }).pmRecord = [];
  });

  const page = await context.newPage();
  await page.goto("http://login.a.localhost:18790/inline-login.html");
  await clickIcon(page, "input[type=password]");
  await (await inlineFrame(page)).getByRole("button", { name: /Сайт A/ }).click();
  await expect(page.locator("#password")).toHaveValue(seeded.password);
  await inlineFrameGone(page);

  await page.goto("http://login.a.localhost:18790/inline-login.html");
  await page.locator("#email").fill("new@a.test");
  await page.locator("#password").fill(saved);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL(/done=1/);
  const banner = await inlineFrame(page);
  await banner.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => (await serverLogins(user)).length).toBe(2);
  await inlineFrameGone(page);

  const record = await worker.evaluate(
    () => (self as unknown as { pmRecord: string[] | null }).pmRecord ?? [],
  );
  const text = record.join(" ");
  expect(text).toContain("nonce"); // the recorder did see the traffic
  for (const secret of [seeded.password, seeded.name, seeded.username, saved]) {
    expect(text).not.toContain(secret);
  }
});
