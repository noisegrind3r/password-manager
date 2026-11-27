import { ApiError, NetworkError, VaultLockedError, WrongPasswordError } from "@pm/client";
import { expect, test } from "vitest";
import { errorMessage } from "../src/lib/errors";

test("maps API and client errors to Russian messages", () => {
  expect(errorMessage(new ApiError(401, "invalid_credentials", "x", {}))).toBe(
    "Неверный email или пароль",
  );
  expect(errorMessage(new ApiError(429, "rate_limited", "x", { retryAfter: 12 }))).toBe(
    "Слишком много попыток, попробуйте через 12 с",
  );
  expect(errorMessage(new ApiError(429, "rate_limited", "x", {}))).toBe(
    "Слишком много попыток, попробуйте позже",
  );
  expect(errorMessage(new ApiError(403, "account_disabled", "x", {}))).toBe(
    "Аккаунт отключён администратором",
  );
  expect(errorMessage(new WrongPasswordError())).toBe("Неверный мастер-пароль");
  expect(errorMessage(new NetworkError(new TypeError("x")))).toBe("Сервер недоступен");
  expect(errorMessage(new VaultLockedError())).toBe("Хранилище заблокировано");
  expect(errorMessage(new Error("anything"))).toBe("Что-то пошло не так");
});
