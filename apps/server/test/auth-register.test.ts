import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { invites, users } from "../src/db/schema";
import { DAY, inviteToken, registerUser, registrationBody, useTestApp } from "./helpers";

const t = useTestApp();
const register = (payload: object) =>
  t.app.inject({ method: "POST", url: "/api/v1/auth/register", payload });
const prelogin = (email: string) =>
  t.app.inject({ method: "POST", url: "/api/v1/auth/prelogin", payload: { email } });

describe("registration", () => {
  test("creates the user and consumes the invite", async () => {
    const token = await inviteToken(t);
    const res = await register(registrationBody("alice@example.com", token));
    expect(res.statusCode).toBe(201);
    const { userId } = res.json();
    const user = await t.db.query.users.findFirst({ where: eq(users.id, userId) });
    expect(user).toMatchObject({ email: "alice@example.com", role: "user", vaultRevision: 0 });
    expect(user?.authHash.startsWith("$argon2id$")).toBe(true);
    expect(user?.settings).toEqual({ defaultUriMatch: "domain", lockTimeoutMinutes: 15 });
    const [invite] = await t.db.select().from(invites);
    expect(invite).toMatchObject({ usedBy: userId });
    expect(invite?.usedAt).not.toBeNull();
  });

  test("normalizes email", async () => {
    const res = await register(registrationBody("  Alice@Example.COM ", await inviteToken(t)));
    expect(res.statusCode).toBe(201);
    const [user] = await t.db.select().from(users);
    expect(user?.email).toBe("alice@example.com");
  });

  test("grants the role carried by the invite", async () => {
    const res = await register(
      registrationBody("root@example.com", await inviteToken(t, { role: "admin" })),
    );
    const user = await t.db.query.users.findFirst({ where: eq(users.id, res.json().userId) });
    expect(user?.role).toBe("admin");
  });

  test("rejects a used, expired, unknown or email-bound invite", async () => {
    const token = await inviteToken(t);
    expect((await register(registrationBody("a@example.com", token))).statusCode).toBe(201);
    const reused = await register(registrationBody("b@example.com", token));
    expect(reused.statusCode).toBe(400);
    expect(reused.json().code).toBe("invalid_invite");

    const expiring = await inviteToken(t, { expiresInHours: 1 });
    t.clock.advance(DAY);
    expect((await register(registrationBody("c@example.com", expiring))).json().code).toBe(
      "invalid_invite",
    );
    expect((await register(registrationBody("d@example.com", "nope"))).json().code).toBe(
      "invalid_invite",
    );

    const bound = await inviteToken(t, { email: "e@example.com" });
    expect((await register(registrationBody("f@example.com", bound))).json().code).toBe(
      "invalid_invite",
    );
    expect((await register(registrationBody("E@example.com", bound))).statusCode).toBe(201);
  });

  test("a duplicate email is a conflict and leaves the second invite unused", async () => {
    await registerUser(t, "dup@example.com");
    const token = await inviteToken(t);
    const res = await register(registrationBody("DUP@example.com", token));
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("conflict");
    const all = await t.db.select().from(invites);
    expect(all.filter((i) => i.usedAt === null)).toHaveLength(1);
  });

  test("rejects weak KDF parameters and malformed keys", async () => {
    const token = await inviteToken(t);
    const weak = {
      ...registrationBody("w@example.com", token),
      kdfParams: { m: 1024, t: 1, p: 1 },
    };
    expect((await register(weak)).json().code).toBe("validation_error");
    const shortKey = { ...registrationBody("w@example.com", token), authKey: "AAAA" };
    expect((await register(shortKey)).json().code).toBe("validation_error");
  });
});

describe("prelogin", () => {
  test("returns the stored salt and parameters for a known email, case-insensitively", async () => {
    const user = await registerUser(t, "alice@example.com");
    const res = await prelogin("ALICE@example.com");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      kdfSalt: user.registration.kdfSalt,
      kdfParams: user.registration.kdfParams,
    });
  });

  test("returns a stable fake salt for unknown emails with the same shape", async () => {
    const first = (await prelogin("ghost@example.com")).json();
    const second = (await prelogin("ghost@example.com")).json();
    const other = (await prelogin("other@example.com")).json();
    expect(first).toEqual(second);
    expect(first.kdfSalt).not.toBe(other.kdfSalt);
    expect(Buffer.from(first.kdfSalt, "base64")).toHaveLength(16);
    expect(first.kdfParams).toEqual({ m: 65536, t: 3, p: 1 });
    expect(Object.keys(first).sort()).toEqual(["kdfParams", "kdfSalt"]);
  });
});
