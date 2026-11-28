import { fileURLToPath } from "node:url";
import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";

const LASTPASS_CSV = fileURLToPath(new URL("./fixtures/lastpass.csv", import.meta.url));

async function openTransfer(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Импорт и экспорт" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Импорт и экспорт" })).toBeVisible();
}

test("imports a LastPass CSV with a preview, then finds everything as duplicates", async ({
  page,
}) => {
  await registerUser(page);
  await openTransfer(page);
  await page.getByLabel("Файл").setInputFiles(LASTPASS_CSV);
  await expect(page.getByText("Логинов: 4, заметок: 1, папок: 3 (новых: 3)")).toBeVisible();
  await expect(page.getByText("Строка 8: название длиннее 500 символов")).toBeVisible();
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page.getByText("Импортировано записей: 5")).toBeVisible();
  await expect(page.getByText("Удалите CSV-файл: в нём пароли в открытом виде")).toBeVisible();

  await page.getByRole("button", { name: "Открыть хранилище" }).click();
  await expect(page.getByRole("link", { name: /^Mail/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Work/Email" })).toBeVisible();

  await openTransfer(page);
  await page.getByLabel("Файл").setInputFiles(LASTPASS_CSV);
  await expect(page.getByText("Найдено дубликатов: 3")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Пропустить дубликаты" })).toBeChecked();
  // with duplicates skipped, two records remain importable: the login without a URL and the note
  await page.getByRole("radio", { name: "Импортировать всё" }).check();
  await expect(page.getByRole("button", { name: "Импортировать" })).toBeEnabled();
});
