import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import {
  clickIcon,
  createUserWithLogin,
  hasInlineFrame,
  inlineFrame,
  lockViaPopup,
  serverLogins,
  signInViaPopup,
} from "./helpers";

const SITE = "http://login.a.localhost:18790";
const HOST = "login.a.localhost:18790";
const INLINE_LOGIN = `${SITE}/inline-login.html`;
const DRAFT_NAME = `Сгенерированный пароль · ${HOST}`;

async function submitLogin(page: Page, email: string, password: string): Promise<void> {
  await page.goto(INLINE_LOGIN);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL(/done=1/);
}

/** Uses the generator on register.html; returns the generated password. */
async function generateOnRegister(page: Page, email: string): Promise<string> {
  await page.goto(`${SITE}/register.html`);
  await page.locator("#email").fill(email);
  await clickIcon(page, "#password");
  const frame = await inlineFrame(page);
  await frame.getByRole("button", { name: "Использовать" }).click();
  await expect(page.locator("#password")).not.toHaveValue("");
  const generated = await page.locator("#password").inputValue();
  expect(generated.length).toBeGreaterThanOrEqual(20);
  await expect(page.locator("#confirm")).toHaveValue(generated);
  return generated;
}

test("a new login is offered and saved", async ({ context, extensionId }) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await submitLogin(page, "new@a.test", "S4ve-me!");
  const banner = await inlineFrame(page);
  await expect(banner.getByText(`Сохранить пароль для ${HOST}?`)).toBeVisible();
  await banner.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => (await serverLogins(user)).length).toBe(1);
  expect(await serverLogins(user)).toEqual([
    {
      name: HOST,
      username: "new@a.test",
      password: "S4ve-me!",
      uris: [INLINE_LOGIN],
      history: [],
    },
  ]);
});

test("a changed password updates the record and keeps the old one in history", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice@a.test", password: "old-pw", uri: SITE }],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await submitLogin(page, "alice@a.test", "new-pw");
  const banner = await inlineFrame(page);
  await expect(banner.getByText("Обновить пароль для «Сайт A»?")).toBeVisible();
  await banner.getByRole("button", { name: "Обновить" }).click();
  await expect.poll(async () => (await serverLogins(user))[0]?.password).toBe("new-pw");
  const [login] = await serverLogins(user);
  expect(login?.history[0]).toBe("old-pw");
});

test("a generated password is a draft at once and becomes the saved login", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  const generated = await generateOnRegister(page, "reg@a.test");
  const drafts = await serverLogins(user);
  expect(drafts.map((l) => l.name)).toEqual([DRAFT_NAME]);
  expect(drafts[0]?.password).toBe(generated);

  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await page.waitForURL(/done=1/);
  const banner = await inlineFrame(page);
  await expect(banner.getByText(`Сохранить пароль для ${HOST}?`)).toBeVisible();
  await banner.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => (await serverLogins(user))[0]?.name).toBe(HOST);
  const logins = await serverLogins(user);
  expect(logins).toHaveLength(1);
  expect(logins[0]).toMatchObject({ name: HOST, username: "reg@a.test", password: generated });
});

test("the draft survives a banner that never shows", async ({ context, extensionId }) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  const generated = await generateOnRegister(page, "lost@a.test");
  await page.close();
  const logins = await serverLogins(user);
  expect(logins).toHaveLength(1);
  expect(logins[0]).toMatchObject({ name: DRAFT_NAME, password: generated });
});

test("a password change without a username updates the site's only record", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice", password: "old", uri: SITE }],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/change.html`);
  await page.locator("#current").fill("old");
  await page.locator("#new1").fill("brand-new-1");
  await page.locator("#new2").fill("brand-new-1");
  await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.waitForURL(/done=1/);
  const banner = await inlineFrame(page);
  await expect(banner.getByText("Обновить пароль для «Сайт A»?")).toBeVisible();
  await banner.getByRole("button", { name: "Обновить" }).click();
  await expect.poll(async () => (await serverLogins(user))[0]?.password).toBe("brand-new-1");
  const [login] = await serverLogins(user);
  expect(login).toMatchObject({ username: "alice", history: ["old"] });
});

test("a change form without autocomplete tokens updates the record with the new password", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice", password: "old-plain", uri: SITE }],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/change-plain.html`);
  await page.locator("#p1").fill("old-plain");
  await page.locator("#p2").fill("brand-new-2");
  await page.locator("#p3").fill("brand-new-2");
  await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.waitForURL(/done=1/);
  const banner = await inlineFrame(page);
  await expect(banner.getByText("Обновить пароль для «Сайт A»?")).toBeVisible();
  await banner.getByRole("button", { name: "Обновить" }).click();
  await expect.poll(async () => (await serverLogins(user))[0]?.password).toBe("brand-new-2");
  const [login] = await serverLogins(user);
  expect(login).toMatchObject({ username: "alice", history: ["old-plain"] });
});

test("a login with already saved credentials shows no banner at all", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice@a.test", password: "known-pw-1", uri: SITE }],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  const mounted: string[] = [];
  page.on("frameattached", (frame) => mounted.push(frame.url()));
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) mounted.push(frame.url());
  });
  await submitLogin(page, "alice@a.test", "known-pw-1");
  // the landing page asks for a pending save on load and 1.5 s after the submit
  await page.waitForTimeout(2500);
  await page.reload();
  await page.waitForTimeout(2000);
  expect(mounted.filter((url) => url.includes("/inline.html"))).toEqual([]);
  expect(await serverLogins(user)).toHaveLength(1);
});

test("a submit while locked says it was not saved", async ({ context, extensionId }) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  await lockViaPopup(context, extensionId);
  const page = await context.newPage();
  await submitLogin(page, "locked@a.test", "not-saved-1");
  const banner = await inlineFrame(page);
  await expect(banner.getByText("Пароль не сохранён: хранилище заблокировано")).toBeVisible();
  await banner.getByRole("button", { name: "Понятно" }).click();
  await expect.poll(() => hasInlineFrame(page)).toBe(false);
  expect(await serverLogins(user)).toEqual([]);
});

test("«Не сейчас» dismisses the banner for good", async ({ context, extensionId }) => {
  const user = await createUserWithLogin();
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await submitLogin(page, "later@a.test", "later-pw-1");
  const banner = await inlineFrame(page);
  await banner.getByRole("button", { name: "Не сейчас" }).click();
  await expect.poll(() => hasInlineFrame(page)).toBe(false);
  await page.reload();
  // the reloaded page asks for a pending save on load; give it time to (not) show one
  await page.waitForTimeout(2000);
  expect(hasInlineFrame(page)).toBe(false);
  expect(await serverLogins(user)).toEqual([]);
});
