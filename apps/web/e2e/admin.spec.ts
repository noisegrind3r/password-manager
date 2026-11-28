import type { Browser, Page } from "@playwright/test";
import { registerUser, signIn } from "./auth-helpers";
import {
  expect,
  guardContext,
  PASSWORD,
  resetInstanceSettings,
  test,
  totpCode,
  uniqueEmail,
} from "./helpers";

async function newGuardedPage(browser: Browser): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  const errors = await guardContext(context);
  return { page: await context.newPage(), errors };
}

async function registerFromLink(page: Page, link: string, email: string): Promise<void> {
  await page.goto(link);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Повторите мастер-пароль").fill(PASSWORD);
  await page
    .getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" })
    .check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Продолжить" }).click();
}

async function createInviteLink(admin: Page): Promise<string> {
  await admin.getByRole("link", { name: "Админка" }).click();
  await admin.getByRole("link", { name: "Инвайты" }).click();
  await admin.getByRole("button", { name: "Создать инвайт" }).click();
  return admin.getByLabel("Ссылка-приглашение").inputValue();
}

test("admin invites a user and disables them", async ({ page: admin, browser }) => {
  await registerUser(admin, { role: "admin" });
  const link = await createInviteLink(admin);
  expect(link).toMatch(/^http:\/\/localhost:4173\/register\?invite=/);

  const user = await newGuardedPage(browser);
  const email = uniqueEmail("invited");
  await registerFromLink(user.page, link, email);
  await expect(user.page).toHaveURL(/\/vault/);

  await admin.getByRole("link", { name: "Пользователи" }).click();
  const row = admin.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: "Отключить" }).click();
  await admin
    .getByRole("dialog", { name: `Отключить пользователя ${email}?` })
    .getByRole("button", { name: "Отключить" })
    .click();
  await expect(row).toContainText("Отключён");

  await user.page.reload();
  await expect(user.page).toHaveURL(/\/(login|unlock)/);
  await signIn(user.page, email, PASSWORD);
  await expect(user.page.getByRole("alert")).toHaveText("Аккаунт отключён администратором");
  expect(user.errors).toEqual([]);
});

test.describe("forced 2FA", () => {
  // the instance setting is shared by every later test
  test.afterEach(async () => {
    await resetInstanceSettings();
  });

  test("required 2FA sends a new user to set it up before the vault opens", async ({
    page: admin,
    browser,
  }) => {
    await registerUser(admin, { role: "admin" });
    // The admin needs a second factor too: the same server gate guards the admin endpoints.
    await admin.getByRole("link", { name: "Настройки" }).click();
    await admin.getByRole("link", { name: "Безопасность" }).click();
    await admin.getByRole("button", { name: "Подключить" }).click();
    const adminSecret = (await admin.getByTestId("totp-secret").textContent())?.trim() ?? "";
    await admin.getByLabel("Код из приложения").fill(totpCode(adminSecret));
    await admin.getByRole("button", { name: "Подтвердить" }).click();
    await admin
      .getByRole("dialog", { name: "Коды восстановления" })
      .getByRole("button", { name: "Готово" })
      .click();

    const link = await createInviteLink(admin);
    await admin.getByRole("link", { name: "Настройки инстанса" }).click();
    const required = admin.getByRole("switch", { name: "Требовать 2FA" });
    await required.click();
    await expect(required).toBeChecked();

    {
      const user = await newGuardedPage(browser);
      await registerFromLink(user.page, link, uniqueEmail("forced"));
      await expect(user.page).toHaveURL(/\/setup-2fa$/);
      await user.page.getByRole("button", { name: "Подключить" }).click();
      const secret = (await user.page.getByTestId("totp-secret").textContent())?.trim() ?? "";
      await user.page.getByLabel("Код из приложения").fill(totpCode(secret));
      await user.page.getByRole("button", { name: "Подтвердить" }).click();
      await user.page
        .getByRole("dialog", { name: "Коды восстановления" })
        .getByRole("button", { name: "Готово" })
        .click();
      await user.page.getByLabel("Мастер-пароль").fill(PASSWORD);
      await user.page.getByRole("button", { name: "Открыть хранилище" }).click();
      await expect(user.page).toHaveURL(/\/vault/);
      expect(user.errors).toEqual([]);
    }
  });
});
