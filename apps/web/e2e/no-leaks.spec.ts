import { registerUser, unlock } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin } from "./vault-helpers";

test("nothing secret is stored in the browser", async ({ page }) => {
  const { password } = await registerUser(page);
  const secret = "leak-check-secret-9f3a";
  await createLogin(page, { name: "Проверка утечки", password: secret });
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await unlock(page, password);
  await expect(page).toHaveURL(/\/vault/);

  const storage = await page.evaluate(async () => ({
    local: Object.entries(localStorage),
    session: sessionStorage.length,
    databases: (await indexedDB.databases()).length,
  }));
  expect(storage.local.map(([key]) => key)).toContain("pm.session");
  const allowed = ["pm.session", "pm.theme", "pm.lastEmail", "pm.rememberEmail"];
  for (const [key, value] of storage.local) {
    expect(allowed).toContain(key);
    expect(value).not.toContain(secret);
    expect(value).not.toContain(password);
  }
  expect(storage.session).toBe(0);
  expect(storage.databases).toBe(0);
});
