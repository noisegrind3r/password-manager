import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin } from "./vault-helpers";

test("audit lists weak, reused and leaked passwords", async ({ page, context }) => {
  // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
  await context.route("https://api.pwnedpasswords.com/range/5BAA6", (route) =>
    route.fulfill({ status: 200, body: "1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n" }),
  );
  await registerUser(page);
  await createLogin(page, { name: "Форум", password: "password" });
  await createLogin(page, { name: "Магазин", password: "password" });
  await createLogin(page, { name: "Сейф", password: "kX9#vL2$qW8!mN4@Zq7" });
  await page.getByRole("link", { name: "Аудит" }).click();

  const weak = page.getByRole("region", { name: /Слабые пароли/ });
  await expect(weak.getByRole("heading")).toHaveText("Слабые пароли (2)");
  await expect(weak.getByRole("link", { name: "Форум" })).toBeVisible();
  await expect(weak.getByRole("link", { name: "Магазин" })).toBeVisible();
  const reused = page.getByRole("region", { name: /Повторяющиеся пароли/ });
  await expect(reused.getByRole("heading")).toHaveText("Повторяющиеся пароли (2)");
  await expect(page.getByRole("region", { name: /Старые пароли/ })).toContainText(
    "Проблем не найдено",
  );

  await page.getByRole("button", { name: "Проверить утечки" }).click();
  const leaked = page.getByRole("region", { name: /Найдены в утечках/ });
  await expect(leaked.getByRole("link", { name: "Форум" })).toBeVisible();
  await expect(leaked.getByRole("link", { name: "Сейф" })).toHaveCount(0);

  await weak.getByRole("link", { name: "Форум" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Форум" })).toBeVisible();
});
