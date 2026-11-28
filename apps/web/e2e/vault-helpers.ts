import type { Page } from "@playwright/test";
import { expect } from "./helpers";

export async function createLogin(
  page: Page,
  item: { name: string; username?: string; password?: string; uri?: string; folder?: string },
): Promise<void> {
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill(item.name);
  await page.getByLabel("Логин", { exact: true }).fill(item.username ?? "alice");
  if (item.password) await page.getByLabel("Пароль", { exact: true }).fill(item.password);
  if (item.uri) await page.getByLabel("URL").first().fill(item.uri);
  if (item.folder) await page.getByLabel("Папка").selectOption({ label: item.folder });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 2, name: item.name })).toBeVisible();
}

export function itemLink(page: Page, name: string) {
  return page
    .getByRole("list", { name: "Записи" })
    .getByRole("link", { name: new RegExp(`^${name}`) });
}
