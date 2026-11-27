import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { securityEvents, users } from "../src/db/schema";
import { DAY, MINUTE, randomBase64, registerAndLogin, registerUser, useTestApp } from "./helpers";

const t = useTestApp();
const loginRequest = (email: string, authKey: string) =>
  t.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, authKey, deviceName: "Laptop", deviceType: "web" },
  });
const getAccount = (token: string) =>
  t.app.inject({
    method: "GET",
    url: "/api/v1/account",
    headers: { authorization: `Bearer ${token}` },
  });

describe("login", () => {
  test("returns a session token and the wrapped account keys", async () => {
    const user = await registerUser(t, "alice@example.com");
    const res = await loginRequest(user.email, user.authKey);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ status: "ok", userId: user.userId });
    expect(body.accountKeys).toEqual({
      protectedUserKey: user.registration.protectedUserKey,
      encryptedPrivateKey: user.registration.encryptedPrivateKey,
      publicKey: user.registration.publicKey,
    });
    const account = await getAccount(body.sessionToken);
    expect(account.statusCode).toBe(200);
    expect(account.json()).toEqual({
      userId: user.userId,
      email: "alice@example.com",
      role: "user",
      settings: { defaultUriMatch: "domain", lockTimeoutMinutes: 15 },
      twoFactor: { totp: false, webauthn: [], recoveryCodesRemaining: 0 },
    });
  });

  test("logs in with differently cased email", async () => {
    const user = await registerUser(t, "alice@example.com");
    expect((await loginRequest(" ALICE@Example.com", user.authKey)).statusCode).toBe(200);
  });

  test("wrong key and unknown email give the same answer", async () => {
    const user = await registerUser(t, "alice@example.com");
    const wrong = await loginRequest(user.email, randomBase64(32));
    const unknown = await loginRequest("ghost@example.com", randomBase64(32));
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
    expect(wrong.json().code).toBe("invalid_credentials");
  });

  test("locks an email after ten failures for fifteen minutes, known or not", async () => {
    const user = await registerUser(t, "alice@example.com");
    for (let i = 0; i < 10; i++) await loginRequest(user.email, randomBase64(32));
    const blocked = await loginRequest(user.email, user.authKey);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe("rate_limited");

    for (let i = 0; i < 10; i++) await loginRequest("ghost@example.com", randomBase64(32));
    expect((await loginRequest("ghost@example.com", randomBase64(32))).statusCode).toBe(429);

    t.clock.advance(16 * MINUTE);
    expect((await loginRequest(user.email, user.authKey)).statusCode).toBe(200);
  });

  test("a disabled account cannot log in and its sessions stop working", async () => {
    const user = await registerAndLogin(t);
    await t.db.update(users).set({ disabledAt: t.clock.now() }).where(eq(users.id, user.userId));
    const res = await loginRequest(user.email, user.authKey);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("account_disabled");
    expect((await getAccount(user.token)).statusCode).toBe(401);
  });

  test("records successful and failed logins", async () => {
    const user = await registerUser(t);
    await loginRequest(user.email, randomBase64(32));
    await loginRequest(user.email, user.authKey);
    const events = await t.db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.userId, user.userId));
    expect(events.map((e) => e.type).sort()).toEqual(["login_failed", "login_success"]);
  });
});

describe("sessions", () => {
  test("missing or unknown tokens are rejected", async () => {
    const none = await t.app.inject({ method: "GET", url: "/api/v1/account" });
    expect(none.statusCode).toBe(401);
    expect(none.json().code).toBe("session_expired");
    expect((await getAccount("not-a-token")).statusCode).toBe(401);
  });

  test("expire after 30 idle days and slide while used", async () => {
    const idle = await registerAndLogin(t);
    const active = await registerAndLogin(t);
    t.clock.advance(20 * DAY);
    expect((await getAccount(active.token)).statusCode).toBe(200);
    t.clock.advance(11 * DAY);
    expect((await getAccount(idle.token)).statusCode).toBe(401);
    expect((await getAccount(active.token)).statusCode).toBe(200);
  });

  test("expire 90 days after creation even when used daily-ish", async () => {
    const user = await registerAndLogin(t);
    for (let day = 20; day <= 80; day += 20) {
      t.clock.advance(20 * DAY);
      expect((await getAccount(user.token)).statusCode).toBe(200);
    }
    t.clock.advance(11 * DAY);
    expect((await getAccount(user.token)).statusCode).toBe(401);
  });

  test("logout revokes the session", async () => {
    const user = await registerAndLogin(t);
    const res = await t.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: user.headers,
    });
    expect(res.statusCode).toBe(204);
    expect((await getAccount(user.token)).statusCode).toBe(401);
  });
});
