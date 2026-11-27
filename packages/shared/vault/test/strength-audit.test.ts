import { describe, expect, test } from "vitest";
import { type AuditInput, auditVault, type ItemPayload, passwordStrength } from "../src/index";

const DAY = 86_400_000;
const NOW = Date.parse("2026-06-01T00:00:00.000Z");

function login(id: string, password: string, extra: Partial<AuditInput> = {}): AuditInput {
  const payload: ItemPayload = {
    schemaVersion: 1,
    type: "login",
    name: `Site ${id}`,
    favorite: false,
    login: { username: `user-${id}`, password, uris: [] },
    passwordHistory: [],
  };
  return { id, deletedAt: null, createdAt: new Date(NOW - DAY).toISOString(), payload, ...extra };
}

describe("passwordStrength", () => {
  test("scores common passwords low and long random ones high", async () => {
    expect(await passwordStrength("password")).toBe(0);
    expect(await passwordStrength("kX9#vL2$qW8!mN4@")).toBe(4);
  });

  test("penalizes passwords built from the user's own inputs", async () => {
    const withInput = await passwordStrength("alicealice2026", ["alice"]);
    const without = await passwordStrength("alicealice2026");
    expect(withInput).toBeLessThanOrEqual(without);
  });
});

describe("auditVault", () => {
  test("finds weak, reused and old passwords among active logins", async () => {
    const result = await auditVault(
      [
        login("a", "password"),
        login("b", "password"),
        login("c", "kX9#vL2$qW8!mN4@"),
        login("d", "Zq7!rT5@wP3#yU1$", { createdAt: new Date(NOW - 400 * DAY).toISOString() }),
        login("e", "password", { deletedAt: new Date(NOW).toISOString() }),
        {
          id: "n",
          deletedAt: null,
          createdAt: new Date(NOW).toISOString(),
          payload: { schemaVersion: 1, type: "note", name: "Note", favorite: false },
        },
      ],
      NOW,
    );
    expect(result.weak.sort()).toEqual(["a", "b"]);
    expect(result.reused.sort()).toEqual(["a", "b"]);
    expect(result.old).toEqual(["d"]);
  });

  test("uses the last password change, not the creation date, for age", async () => {
    const item = login("x", "Zq7!rT5@wP3#yU1$", {
      createdAt: new Date(NOW - 800 * DAY).toISOString(),
    });
    if (item.payload.type === "login") {
      item.payload.passwordHistory = [
        { password: "older", changedAt: new Date(NOW - 10 * DAY).toISOString() },
      ];
    }
    expect((await auditVault([item], NOW)).old).toEqual([]);
  });
});
