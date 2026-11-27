import { expect, test } from "vitest";
import { t } from "../src/i18n/t";

test("returns the Russian string and substitutes parameters", () => {
  expect(t("auth.login.title")).toBe("Вход");
  expect(t("error.rateLimited", { seconds: 30 })).toBe(
    "Слишком много попыток, попробуйте через 30 с",
  );
});

test("leaves unknown placeholders intact", () => {
  expect(t("error.rateLimited")).toBe("Слишком много попыток, попробуйте через {seconds} с");
});
