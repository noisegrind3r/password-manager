import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerUser, signOut } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin } from "./vault-helpers";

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

test("an encrypted export opens in another account; a wrong password is refused", async ({
  page,
}) => {
  await registerUser(page);
  await createLogin(page, { name: "Перенос", username: "mover", password: "moved-secret-1" });
  await openTransfer(page);
  const exporting = page.getByRole("region", { name: "Зашифрованный экспорт" });
  const exportPassword = "Export-Password-Strong-2026!";
  await exporting.getByLabel("Пароль экспорта", { exact: true }).fill(exportPassword);
  await exporting.getByLabel("Повторите пароль").fill(exportPassword);
  const downloadPromise = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "Скачать" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^pm-export-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await download.path();
  expect(readFileSync(file, "utf8")).not.toContain("moved-secret-1");

  await signOut(page);
  await registerUser(page);
  await openTransfer(page);
  const importing = page.getByRole("region", { name: "Импорт", exact: true });
  await importing.getByLabel("Источник").selectOption({ label: "Экспорт этого менеджера (.json)" });
  await importing.getByLabel("Файл").setInputFiles(file);
  await importing.getByLabel("Пароль экспорта").fill("wrong-password-for-sure");
  await importing.getByRole("button", { name: "Открыть" }).click();
  await expect(page.getByText("Неверный пароль или повреждённый файл")).toBeVisible();
  await importing.getByLabel("Пароль экспорта").fill(exportPassword);
  await importing.getByRole("button", { name: "Открыть" }).click();
  await expect(page.getByText("Логинов: 1, заметок: 0, папок: 0 (новых: 0)")).toBeVisible();
  await importing.getByRole("button", { name: "Импортировать" }).click();
  await expect(page.getByText("Импортировано записей: 1")).toBeVisible();
  await page.getByRole("button", { name: "Открыть хранилище" }).click();
  await expect(page.getByRole("link", { name: /^Перенос/ })).toBeVisible();
});

test("a plaintext CSV export asks for confirmation and contains the records", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Открытый", username: "plain", password: "plain-secret-1" });
  await openTransfer(page);
  const plain = page.getByRole("region", { name: "Открытый экспорт" });
  await plain.getByLabel("Формат").selectOption({ label: "CSV (LastPass)" });
  await plain.getByRole("button", { name: "Скачать" }).click();
  const dialog = page.getByRole("dialog", { name: "Скачать файл без шифрования?" });
  await expect(dialog).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Скачать" }).click();
  const csv = readFileSync(await (await downloadPromise).path(), "utf8");
  expect(csv.split("\r\n")[0]).toBe("url,username,password,totp,extra,name,grouping,fav");
  expect(csv).toContain("plain-secret-1");
  expect(csv).toContain("Открытый");
});
