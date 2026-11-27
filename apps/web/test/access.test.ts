import type { VaultSnapshot } from "@pm/client";
import { expect, test } from "vitest";
import { decideAccess } from "../src/app/access";

const signedOut: VaultSnapshot = { state: "signed-out" };
const locked: VaultSnapshot = { state: "locked" };
const unlocked = (role: "user" | "admin" = "user") =>
  ({ state: "unlocked", role }) as unknown as VaultSnapshot;

test("signed-out pages", () => {
  expect(decideAccess({ need: "signed-out" }, signedOut, false)).toBeNull();
  expect(decideAccess({ need: "signed-out" }, locked, false)).toBe("/unlock");
  expect(decideAccess({ need: "signed-out" }, unlocked(), false)).toBe("/vault");
});

test("the two-factor step needs a pending sign-in", () => {
  expect(decideAccess({ need: "pending" }, signedOut, true)).toBeNull();
  expect(decideAccess({ need: "pending" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "pending" }, unlocked(), false)).toBe("/vault");
});

test("locked pages return to the requested address after unlocking", () => {
  expect(decideAccess({ need: "locked" }, locked, false)).toBeNull();
  expect(decideAccess({ need: "locked" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "locked", returnTo: "/audit" }, unlocked(), false)).toBe("/audit");
  expect(decideAccess({ need: "locked", returnTo: "//evil" }, unlocked(), false)).toBe("/vault");
});

test("unlocked pages remember where the user was going", () => {
  expect(decideAccess({ need: "unlocked", here: "/audit?x=1" }, locked, false)).toBe(
    "/unlock?returnTo=%2Faudit%3Fx%3D1",
  );
  expect(decideAccess({ need: "unlocked", here: "/audit" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "unlocked", here: "/audit" }, unlocked(), false)).toBeNull();
});

test("admin pages", () => {
  expect(decideAccess({ need: "admin", here: "/admin" }, unlocked("user"), false)).toBe("/vault");
  expect(decideAccess({ need: "admin", here: "/admin" }, unlocked("admin"), false)).toBeNull();
});
