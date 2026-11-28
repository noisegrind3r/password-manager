import { registerUser, signIn, signOut, unlock } from "./auth-helpers";
import { addVirtualAuthenticator, expect, freshTotp, test, totpCode, totpStep } from "./helpers";

async function openSecurity(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("link", { name: "Безопасность" }).click();
}

test("enables TOTP, signs in with a code and with a recovery code", async ({ page }) => {
  const { email, password } = await registerUser(page);
  await openSecurity(page);
  await page.getByRole("button", { name: "Подключить" }).click();
  await expect(page.getByAltText("QR-код для приложения-аутентификатора")).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").textContent())?.trim() ?? "";
  const enabledAt = totpStep();
  await page.getByLabel("Код из приложения").fill(totpCode(secret));
  await page.getByRole("button", { name: "Подтвердить" }).click();
  const codesDialog = page.getByRole("dialog", { name: "Коды восстановления" });
  await expect(codesDialog).toBeVisible();
  const codes = await codesDialog.getByTestId("recovery-codes").locator("li").allTextContents();
  expect(codes).toHaveLength(10);
  await codesDialog.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Осталось кодов: 10")).toBeVisible();

  await signOut(page);
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/login\/2fa$/);
  await page.getByLabel("Код", { exact: true }).fill(await freshTotp(secret, enabledAt));
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page).toHaveURL(/\/vault/);

  await signOut(page);
  await signIn(page, email, password);
  await page.getByRole("radio", { name: "Код восстановления" }).check();
  await page.getByLabel("Код", { exact: true }).fill(codes[0]?.trim() ?? "");
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page).toHaveURL(/\/vault/);
  await openSecurity(page);
  await expect(page.getByText("Осталось кодов: 9")).toBeVisible();
});

test("adds a security key and signs in with it", async ({ page }) => {
  await addVirtualAuthenticator(page);
  const { email, password } = await registerUser(page);
  await openSecurity(page);
  await page.getByLabel("Название ключа").fill("Тестовый ключ");
  await page.getByRole("button", { name: "Добавить ключ" }).click();
  await page
    .getByRole("dialog", { name: "Коды восстановления" })
    .getByRole("button", { name: "Готово" })
    .click();
  await expect(page.getByText("Тестовый ключ")).toBeVisible();

  await signOut(page);
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/login\/2fa$/);
  await page.getByRole("radio", { name: "Ключ безопасности" }).check();
  await page.getByRole("button", { name: "Использовать ключ" }).click();
  await expect(page).toHaveURL(/\/vault/);
});

test("locks after the idle timeout", async ({ page }) => {
  await page.clock.install();
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByLabel("Тайм-аут блокировки (мин)").fill("1");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByText("Настройки сохранены").first()).toBeVisible();
  await page.clock.fastForward("01:05");
  await expect(page).toHaveURL(/\/unlock/);
  await expect(page.getByText("Хранилище заблокировано из-за бездействия")).toBeVisible();
});

test("changes the master password", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  const next = "A-Completely-Different-Master-2026";
  await page.getByLabel("Новый мастер-пароль", { exact: true }).fill(next);
  await page.getByLabel("Повторите новый мастер-пароль").fill(next);
  await page.getByRole("button", { name: "Сменить мастер-пароль" }).click();
  await expect(page.getByText("Мастер-пароль изменён").first()).toBeVisible();
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await unlock(page, next);
  await expect(page).toHaveURL(/\/settings/);
});

test("asks for the master password when the server requires re-authentication", async ({
  page,
}) => {
  const { password } = await registerUser(page);
  await openSecurity(page);
  let forced = false;
  await page.route("**/api/v1/2fa/totp/setup", async (route) => {
    if (forced) return route.continue();
    forced = true;
    await route.fulfill({
      status: 403,
      contentType: "application/problem+json",
      body: JSON.stringify({
        type: "about:blank",
        title: "x",
        status: 403,
        code: "reauth_required",
      }),
    });
  });
  await page.getByRole("button", { name: "Подключить" }).click();
  const reauth = page.getByRole("dialog", { name: "Подтвердите личность" });
  await expect(reauth).toBeVisible();
  await reauth.getByLabel("Мастер-пароль").fill(password);
  await reauth.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page.getByTestId("totp-secret")).toBeVisible();
});

test("unknown settings paths land on the account page", async ({ page }) => {
  const { password } = await registerUser(page);
  await page.goto("/settings/nope");
  await unlock(page, password);
  await expect(page).toHaveURL(/\/settings\/account$/);
});

test("lists this device among sessions", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("link", { name: "Устройства" }).click();
  await expect(page.getByText("Это устройство")).toBeVisible();
  await page.getByRole("link", { name: "Журнал" }).click();
  await expect(page.getByText("Успешный вход").first()).toBeVisible();
});
