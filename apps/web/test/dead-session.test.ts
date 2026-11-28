import { expect, test } from "vitest";
import { shouldSignOutLocked } from "../src/vault/dead-session";

test("signs out only a locked vault whose token is gone", () => {
  expect(shouldSignOutLocked("locked", null)).toBe(true);
  expect(shouldSignOutLocked("locked", "newer-token")).toBe(false);
  expect(shouldSignOutLocked("unlocked", null)).toBe(false);
  expect(shouldSignOutLocked("signed-out", null)).toBe(false);
});
