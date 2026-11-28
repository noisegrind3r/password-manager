import { SESSION_KEY } from "@pm/client";
import { expect, test } from "vitest";
import { storageAction } from "../src/vault/storage-action";

test("ignores other keys", () => {
  expect(storageAction({ key: "pm.theme" }, "locked", null)).toBe("none");
});

test("a locked tab signs out when the token is gone", () => {
  expect(storageAction({ key: SESSION_KEY }, "locked", null)).toBe("sign-out");
  expect(storageAction({ key: null }, "locked", null)).toBe("sign-out");
});

test("a stale removal event does not sign out a fresh session", () => {
  expect(storageAction({ key: SESSION_KEY }, "locked", "fresh-token")).toBe("focus");
  expect(storageAction({ key: null }, "locked", "fresh-token")).toBe("focus");
});

test("other states just re-check", () => {
  expect(storageAction({ key: SESSION_KEY }, "unlocked", null)).toBe("focus");
  expect(storageAction({ key: SESSION_KEY }, "signed-out", null)).toBe("focus");
});
