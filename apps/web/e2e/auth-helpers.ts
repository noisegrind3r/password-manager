import type { Page } from "@playwright/test";
import { expect, invite, PASSWORD, uniqueEmail } from "./helpers";

export async function registerUser(
  page: Page,
  opts: { email?: string; password?: string; role?: "user" | "admin"; inviteToken?: string } = {},
): Promise<{ email: string; password: string }> {
  const email = opts.email ?? uniqueEmail(opts.role ?? "user");
  const password = opts.password ?? PASSWORD;
  const token = opts.inviteToken ?? (await invite(opts.role));
  await page.goto(`/register?invite=${encodeURIComponent(token)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(password);
  await page.getByLabel("Повторите мастер-пароль").fill(password);
  await page
    .getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" })
    .check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page.getByRole("heading", { name: "Аварийный лист" })).toBeVisible();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page).toHaveURL(/\/vault/);
  return { email, password };
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Мастер-пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/login/);
}

export async function unlock(page: Page, password: string): Promise<void> {
  await page.getByLabel("Мастер-пароль").fill(password);
  await page.getByRole("button", { name: "Разблокировать" }).click();
}
