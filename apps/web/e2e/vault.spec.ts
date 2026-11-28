import { registerUser, unlock } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin, itemLink } from "./vault-helpers";

test("creates a login with the generator, finds it, copies the password and keeps history", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await registerUser(page);
  await expect(page.getByText("Хранилище пусто")).toBeVisible();
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill("Почта");
  await page.getByLabel("Логин", { exact: true }).fill("alice");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  await page.getByLabel("Длина").fill("24");
  await page.getByRole("button", { name: "Использовать" }).click();
  const generated = await page.getByLabel("Пароль", { exact: true }).inputValue();
  expect(generated).toHaveLength(24);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Почта" })).toBeVisible();

  await createLogin(page, { name: "Банк", password: "bank-pass-1" });
  await page.getByLabel("Поиск").fill("почта");
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await itemLink(page, "Почта").click();

  await page.getByRole("button", { name: "Копировать пароль" }).click();
  await expect(page.getByText("Скопировано, очистится через 30 с").first()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(generated);

  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByLabel("Пароль", { exact: true }).fill("a-brand-new-password-2026");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "История паролей" }).click();
  const history = page.getByTestId("password-history");
  await history.getByRole("button", { name: "Показать" }).click();
  await expect(history).toContainText(generated);
});

test("shows a live TOTP code for a login with a secret", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill("С кодом");
  await page.getByLabel("TOTP-секрет").fill("not base32 !");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Неверный TOTP-секрет")).toBeVisible();
  await page.getByLabel("TOTP-секрет").fill("JBSWY3DPEHPK3PXP");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("progressbar", { name: "Секунд до смены кода" })).toBeVisible();
  await expect(page.getByTestId("totp-code")).toHaveText(/^\d{3}\s?\d{3}$/);
});

test("editing a record changed in another tab offers to keep mine", async ({ context }) => {
  const a = await context.newPage();
  const { password } = await registerUser(a);
  await createLogin(a, { name: "Общая", password: "p0" });
  const b = await context.newPage();
  await b.goto("/vault");
  await unlock(b, password);
  await itemLink(b, "Общая").click();
  await b.getByRole("button", { name: "Редактировать" }).click();

  await a.getByRole("button", { name: "Редактировать" }).click();
  await a.getByLabel("Название").fill("Изменено в A");
  await a.getByRole("button", { name: "Сохранить" }).click();
  await expect(a.getByRole("heading", { level: 2, name: "Изменено в A" })).toBeVisible();

  await b.getByLabel("Название").fill("Изменено в B");
  await b.getByRole("button", { name: "Сохранить" }).click();
  await expect(
    b.getByRole("dialog", { name: "Запись изменена на другом устройстве" }),
  ).toBeVisible();
  await b.getByRole("button", { name: "Оставить мою" }).click();
  await expect(b.getByRole("heading", { level: 2, name: "Изменено в B" })).toBeVisible();

  await a.reload();
  await unlock(a, password);
  await itemLink(a, "Изменено в B").click();
  await expect(a.getByRole("heading", { level: 2, name: "Изменено в B" })).toBeVisible();
});

test("after locking, going back does not reveal the record", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Секрет", password: "top-secret-value" });
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await expect(page).toHaveURL(/\/unlock/);
  await page.goBack();
  await expect(page).toHaveURL(/\/unlock/);
  await expect(page.getByText("Секрет")).toHaveCount(0);
});
