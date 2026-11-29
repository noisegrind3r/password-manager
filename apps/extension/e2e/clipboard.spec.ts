import { expect, test } from "./fixtures";
import { configureServer, createUserWithLogin, openPopup, tabIdOf } from "./helpers";

const ORIGIN = "http://login.a.localhost:18790";
const LOGIN = `${ORIGIN}/login.html`;
const SECRET = "clipboard-secret-1";

test("a copied password is on the real clipboard, then cleared after 30 s", async ({
  context,
  extensionId,
  worker,
}) => {
  test.setTimeout(150_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
  const user = await createUserWithLogin({
    logins: [{ name: "Буфер", username: "clip", password: SECRET, uri: ORIGIN, match: "domain" }],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const popup = await openPopup(context, extensionId, await tabIdOf(worker, LOGIN));
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup
    .getByRole("list", { name: "Этот сайт" })
    .getByRole("button", { name: "Копировать пароль" })
    .click();
  await expect(popup.getByRole("status")).toBeVisible();

  const read = async () => {
    await site.bringToFront();
    return site.evaluate(() => navigator.clipboard.readText());
  };
  await expect.poll(read).toBe(SECRET);
  await expect.poll(read, { timeout: 60_000, intervals: [2_000] }).not.toContain(SECRET);
  expect(["", "\u0000"]).toContain(await read());
});
