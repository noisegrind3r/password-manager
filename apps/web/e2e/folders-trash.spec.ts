import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin, itemLink } from "./vault-helpers";

test("trash: delete, restore and delete forever", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Старый", password: "x1" });
  await page.getByRole("button", { name: "В корзину" }).click();
  await expect(itemLink(page, "Старый")).toHaveCount(0);

  await page.getByRole("link", { name: "Корзина" }).click();
  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "Восстановить" }).click();
  await page.getByRole("link", { name: "Все записи" }).click();
  await expect(itemLink(page, "Старый")).toHaveCount(1);

  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "В корзину" }).click();
  await expect(itemLink(page, "Старый")).toHaveCount(0);
  await page.getByRole("link", { name: "Корзина" }).click();
  await expect(page).toHaveURL(/\/vault\/trash/);
  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "Удалить навсегда" }).click();
  const dialog = page.getByRole("dialog", { name: "Удалить запись навсегда?" });
  await dialog.getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Корзина пуста")).toBeVisible();
});

test("folders: create, file an item, rename, and delete moves items out", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("button", { name: "Новая папка" }).click();
  await page.getByLabel("Название папки").fill("Работа");
  await page.getByRole("button", { name: "Создать" }).click();
  const nav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(nav.getByRole("link", { name: "Работа" })).toBeVisible();

  await createLogin(page, { name: "VPN", password: "vpn-pass", folder: "Работа" });
  await createLogin(page, { name: "Личное", password: "own-pass" });
  await nav.getByRole("link", { name: "Работа" }).click();
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await expect(itemLink(page, "VPN")).toBeVisible();

  await page.getByRole("button", { name: "Действия с папкой Работа" }).click();
  await page.getByRole("menuitem", { name: "Переименовать" }).click();
  await page.getByLabel("Название папки").fill("Проекты");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(nav.getByRole("link", { name: "Проекты" })).toBeVisible();

  await page.getByRole("button", { name: "Действия с папкой Проекты" }).click();
  await page.getByRole("menuitem", { name: "Удалить" }).click();
  await page
    .getByRole("dialog", { name: "Удалить папку «Проекты»?" })
    .getByRole("button", { name: "Удалить" })
    .click();
  await expect(nav.getByRole("link", { name: "Проекты" })).toHaveCount(0);
  await page.getByRole("link", { name: "Все записи" }).click();
  await itemLink(page, "VPN").click();
  await page.getByRole("button", { name: "Редактировать" }).click();
  await expect(page.getByLabel("Папка")).toHaveValue("");
});

test("favourites view shows only starred items", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Обычная", password: "a" });
  await createLogin(page, { name: "Любимая", password: "b" });
  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByRole("checkbox", { name: "Избранное" }).check();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("button", { name: "Редактировать" })).toBeVisible();
  await page.getByRole("link", { name: "Избранное" }).click();
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await expect(itemLink(page, "Любимая")).toBeVisible();
});

test("empty states differ per view", async ({ page }) => {
  await registerUser(page);
  await expect(page.getByText("Хранилище пусто")).toBeVisible();
  await createLogin(page, { name: "Единственная", password: "a" });
  await page.getByRole("link", { name: "Избранное" }).click();
  await expect(page.getByText("Нет избранных записей")).toBeVisible();
  await page.getByRole("link", { name: "Корзина" }).click();
  await expect(page.getByText("Корзина пуста")).toBeVisible();
  await page.getByRole("link", { name: "Все записи" }).click();
  await page.getByLabel("Поиск").fill("нет такой");
  await expect(page.getByText("Ничего не найдено")).toBeVisible();
});
