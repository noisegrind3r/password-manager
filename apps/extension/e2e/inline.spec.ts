import { parseTotpSecret, totpNow } from "@pm/vault";
import { expect, test } from "./fixtures";
import {
  clickIcon,
  createUserWithLogin,
  hasInlineFrame,
  inlineFrame,
  inlineFrameGone,
  lockViaPopup,
  openPopup,
  type SeedLogin,
  signInViaPopup,
  tabIdOf,
} from "./helpers";

const SITE = "http://login.a.localhost:18790";
const INLINE_LOGIN = `${SITE}/inline-login.html`;
const SITE_A: SeedLogin = {
  name: "Сайт A",
  username: "alice@a.test",
  password: "pw-A-1",
  uri: SITE,
};

test("icon -> list -> fill; the frame closes", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await clickIcon(page, "input[type=password]");
  const frame = await inlineFrame(page);

  // informational (controller ruling): does the page see the dynamic inline URL or the nonce
  // in its own Resource Timing? Recorded, not asserted.
  const nonce = new URL(frame.url()).hash.slice(1);
  const entries = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((e) => e.name),
  );
  expect(Array.isArray(entries)).toBe(true);
  const timing = {
    inlineUrl: entries.some((name) => name.includes("inline.html")),
    nonce: entries.some((name) => name.includes(nonce)),
    entries: entries.length,
  };
  console.log(`resource timing: ${JSON.stringify(timing)}`);
  test.info().annotations.push({ type: "resource-timing", description: JSON.stringify(timing) });

  await frame.getByRole("button", { name: /Сайт A/ }).click();
  await expect(page.locator("#email")).toHaveValue("alice@a.test");
  await expect(page.locator("#password")).toHaveValue("pw-A-1");
  await inlineFrameGone(page);
});

test("an overlay removed by the page is put back for the next list", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await page.locator("pm-overlay").waitFor({ state: "attached" });
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("pm-overlay")) el.remove();
  });
  await page.click("input[type=email]");
  const frame = await inlineFrame(page);
  await expect(frame.getByRole("button", { name: /Сайт A/ })).toBeVisible();
  expect(await page.locator("pm-overlay").count()).toBe(1);
});

test("programmatic focus does not open the list; a real click does", async ({
  context,
  extensionId,
}) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await page.locator("#email").waitFor();
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector("input")?.focus());
  await page.waitForTimeout(500);
  expect(hasInlineFrame(page)).toBe(false);
  await page.click("input[type=email]");
  const frame = await inlineFrame(page);
  await expect(frame.getByRole("button", { name: /Сайт A/ })).toBeVisible();
});

test("a locked vault offers to unlock", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  await lockViaPopup(context, extensionId);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await clickIcon(page, "input[type=password]");
  const frame = await inlineFrame(page);
  await expect(frame.getByRole("button", { name: "Разблокировать" })).toBeVisible();
  await expect(frame.getByText("Сайт A")).toHaveCount(0);
});

test("the code field lists the last filled record first and fills its code", async ({
  context,
  extensionId,
}) => {
  const secret = "JBSWY3DPEHPK3PXP";
  const user = await createUserWithLogin({ logins: [{ ...SITE_A, totp: secret }] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await clickIcon(page, "input[type=password]");
  await (await inlineFrame(page)).getByRole("button", { name: /Сайт A/ }).click();
  await expect(page.locator("#password")).toHaveValue("pw-A-1");

  await page.goto(`${SITE}/otp.html`);
  await clickIcon(page, "input");
  const frame = await inlineFrame(page);
  // keep clear of a 30 s step boundary between the click and the check
  while (Date.now() % 30_000 > 26_000) await page.waitForTimeout(250);
  await frame.getByRole("button", { name: /Сайт A/ }).click();
  await expect(page.locator("#code")).toHaveValue(/^\d{6}$/);
  const { code } = await totpNow(parseTotpSecret(secret), Date.now());
  await expect(page.locator("#code")).toHaveValue(code);
});

test("a cross-origin frame lists nothing of the top site and is never filled", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const frameUrl = `${SITE}/frame.html`;
  const page = await context.newPage();
  await page.goto(frameUrl);
  const child = page.frames().find((f) => f.url().includes("other.b.localhost"));
  if (!child) throw new Error("no framed form");
  await clickIcon(page, "#password", child);
  const list = await inlineFrame(page);
  await expect(list.getByText("Нет записей для этого сайта")).toBeVisible();
  await expect(list.getByText("Сайт A")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const popup = await openPopup(context, extensionId, await tabIdOf(worker, frameUrl));
  await popup
    .getByRole("list", { name: "Этот сайт" })
    .getByRole("button", { name: "Заполнить" })
    .click();
  await expect(popup.getByRole("status")).toHaveText(
    "Страница не соответствует сайту записи — заполнение отменено",
  );
  await expect(child.locator("#username")).toHaveValue("");
  await expect(child.locator("#password")).toHaveValue("");
});

test("a header search box on a matched host is never filled", async ({
  context,
  extensionId,
  worker,
}) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/header-search.html`);
  await page.bringToFront();
  await worker.evaluate(() =>
    (self as unknown as { pmFillActiveTab: () => Promise<void> }).pmFillActiveTab(),
  );
  await page.waitForTimeout(500);
  await expect(page.locator("input[name=q]")).toHaveValue("");
});

test("a faded overlay ignores clicks (clickjacking guard)", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({ logins: [SITE_A] });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/clickjack.html`);
  await clickIcon(page, "input[type=password]");
  const frame = await inlineFrame(page);
  // the page's own script fades the overlay (an untrusted click: the list stays open)
  await page.evaluate(() => (document.getElementById("hide") as HTMLButtonElement).click());
  const opacity = await page.evaluate(() => {
    const host = document.querySelector("pm-overlay");
    return host ? getComputedStyle(host).opacity : null;
  });
  expect(opacity).toBe("0");
  // IntersectionObserver v2 reports the change within its 100 ms delay
  await page.waitForTimeout(300);
  await frame.getByRole("button", { name: /Сайт A/ }).click({ force: true });
  await page.waitForTimeout(1000);
  await expect(page.locator("#password")).toHaveValue("");
  expect(hasInlineFrame(page)).toBe(true);
});

test("two-step login puts the first-step username first", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({
    logins: [
      { name: "Сайт A1", username: "alice@a.test", password: "pw-alice", uri: SITE },
      { name: "Сайт A2", username: "bob@a.test", password: "pw-bob", uri: SITE },
    ],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/step1.html`);
  await page.locator("#email").fill("bob@a.test");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.waitForURL(/step2\.html/);
  await clickIcon(page, "input[type=password]");
  const frame = await inlineFrame(page);
  const first = frame.locator("li button").first();
  await expect(first).toContainText("bob@a.test");
  await first.click();
  await expect(page.locator("#password")).toHaveValue("pw-bob");
});

test("a list at the 320 px cap still accepts clicks", async ({ context, extensionId }) => {
  const logins = Array.from({ length: 14 }, (_, i) => ({
    name: `Запись ${String(i + 1).padStart(2, "0")}`,
    username: `user${i + 1}@a.test`,
    password: `pw-${i + 1}`,
    uri: SITE,
  }));
  const user = await createUserWithLogin({ logins });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(INLINE_LOGIN);
  await clickIcon(page, "input[type=password]");
  const frame = await inlineFrame(page);
  const box = await (await frame.frameElement()).boundingBox();
  expect(box?.height).toBe(320);
  // the last row sits below the fold of the frame's own scroll box
  await frame.getByRole("button", { name: /Запись 14/ }).click();
  await expect(page.locator("#password")).toHaveValue("pw-14");
});

test("the save banner gets the first-step username", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({
    logins: [
      { name: "Сайт A1", username: "alice@a.test", password: "pw-alice", uri: SITE },
      { name: "Сайт A2", username: "bob@a.test", password: "pw-bob", uri: SITE },
    ],
  });
  await signInViaPopup(context, extensionId, user);
  const page = await context.newPage();
  await page.goto(`${SITE}/step1.html`);
  await page.locator("#email").fill("bob@a.test");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.waitForURL(/step2\.html/);
  await page.locator("#password").fill("pw-bob-2");
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL(/done=1/);
  const banner = await inlineFrame(page);
  await expect(banner.getByText("Обновить пароль для «Сайт A2»?")).toBeVisible();
  await expect(banner.getByText("bob@a.test")).toBeVisible();
});
