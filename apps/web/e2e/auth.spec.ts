import { registerUser, signIn, signOut, unlock } from "./auth-helpers";
import { expect, invite, PASSWORD, test, uniqueEmail } from "./helpers";

test("registers by invite, shows the emergency sheet and an empty vault", async ({ page }) => {
  const email = uniqueEmail();
  await page.goto(`/register?invite=${encodeURIComponent(await invite())}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill("short");
  await page.getByLabel("Повторите мастер-пароль").fill("short");
  await page
    .getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" })
    .check();
  await expect(page.getByRole("button", { name: "Создать аккаунт" })).toBeDisabled();
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Повторите мастер-пароль").fill(`${PASSWORD}x`);
  await expect(page.getByText("Пароли не совпадают")).toBeVisible();
  await page.getByLabel("Повторите мастер-пароль").fill(PASSWORD);
  await expect(page.getByRole("meter", { name: "Надёжность пароля" })).toHaveAttribute(
    "aria-valuenow",
    "4",
  );
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  const sheet = page.getByRole("heading", { name: "Аварийный лист" });
  await expect(sheet).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText("http://localhost:4173")).toBeVisible();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByText("Настройте двухфакторную аутентификацию")).toBeVisible();
});

test("a register link without an invite explains what is needed", async ({ page }) => {
  await page.goto("/register");
  await expect(page.getByText("Нужна ссылка-приглашение от администратора")).toBeVisible();
});

test("a wrong password shows an error, the right one signs in", async ({ page }) => {
  const { email, password } = await registerUser(page);
  await signOut(page);
  await signIn(page, email, "definitely-not-the-password");
  await expect(page.getByRole("alert")).toHaveText("Неверный email или пароль");
  await expect(page.getByLabel("Мастер-пароль")).toHaveValue("");
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/vault/);
});

test("a reload locks the vault; unlocking returns to the same address", async ({ page }) => {
  const { password } = await registerUser(page);
  await page.goto("/audit");
  await expect(page).toHaveURL(/\/unlock\?returnTo=%2Faudit/);
  await expect(page.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await unlock(page, "wrong master password");
  await expect(page.getByRole("alert")).toHaveText("Неверный мастер-пароль");
  await unlock(page, password);
  await expect(page).toHaveURL(/\/audit$/);
});

test("a reload on the two-factor step goes back to login", async ({ page }) => {
  await page.goto("/login/2fa");
  await expect(page).toHaveURL(/\/login$/);
});

test("signing out in one tab sends the other tab to login", async ({ context }) => {
  const first = await context.newPage();
  const { password } = await registerUser(first);
  const second = await context.newPage();
  await second.goto("/vault");
  await unlock(second, password);
  await expect(second).toHaveURL(/\/vault/);
  await signOut(first);
  await expect(second).toHaveURL(/\/login/, { timeout: 15_000 });
});
