import type { LoginSuccess } from "@pm/api";
import { eq, isNull } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { securityEvents, users } from "../src/db/schema";
import {
  login,
  MINUTE,
  randomBase64,
  registerAndLogin,
  type TestUser,
  useTestApp,
} from "./helpers";

const t = useTestApp();
const call = (
  method: "GET" | "PUT" | "POST" | "DELETE",
  url: string,
  user: TestUser,
  payload?: object,
) => t.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, payload });
const newPassword = () => ({
  kdfSalt: randomBase64(16),
  kdfParams: { m: 65536, t: 3, p: 1 },
  authKey: randomBase64(32),
  protectedUserKey: randomBase64(73),
});
const loginRaw = (email: string, authKey: string) =>
  t.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, authKey, deviceName: "d", deviceType: "web" },
  });

describe("password change", () => {
  test("requires a recent re-authentication", async () => {
    const user = await registerAndLogin(t);
    t.clock.advance(6 * MINUTE);
    const res = await call("PUT", "/account/password", user, newPassword());
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("reauth_required");
  });

  test("replaces the login material and revokes other sessions", async () => {
    const user = await registerAndLogin(t);
    const other = (await login(t, user.email, user.authKey)) as LoginSuccess;
    const next = newPassword();
    expect((await call("PUT", "/account/password", user, next)).statusCode).toBe(204);

    const pre = await t.app.inject({
      method: "POST",
      url: "/api/v1/auth/prelogin",
      payload: { email: user.email },
    });
    expect(pre.json().kdfSalt).toBe(next.kdfSalt);
    expect((await loginRaw(user.email, user.authKey)).statusCode).toBe(401);
    const fresh = await loginRaw(user.email, next.authKey);
    expect(fresh.json().accountKeys.protectedUserKey).toBe(next.protectedUserKey);

    const otherHeaders = { authorization: `Bearer ${other.sessionToken}` };
    const otherRes = await t.app.inject({
      method: "GET",
      url: "/api/v1/account",
      headers: otherHeaders,
    });
    expect(otherRes.statusCode).toBe(401);
    expect((await call("GET", "/account", user)).statusCode).toBe(200);

    const events = await t.db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.userId, user.userId));
    expect(events.map((e) => e.type)).toContain("password_changed");
  });

  test("rejects weak KDF parameters", async () => {
    const user = await registerAndLogin(t);
    const res = await call("PUT", "/account/password", user, {
      ...newPassword(),
      kdfParams: { m: 8192, t: 1, p: 1 },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("sessions", () => {
  test("lists devices and marks the current one", async () => {
    const user = await registerAndLogin(t);
    await login(t, user.email, user.authKey);
    const res = await call("GET", "/account/sessions", user);
    expect(res.json()).toHaveLength(2);
    expect(res.json().filter((s: { current: boolean }) => s.current)).toHaveLength(1);
  });

  test("revokes another device, but not a session of someone else", async () => {
    const user = await registerAndLogin(t);
    const stranger = await registerAndLogin(t);
    const second = (await login(t, user.email, user.authKey)) as LoginSuccess;
    const list: { id: string; current: boolean }[] = (
      await call("GET", "/account/sessions", user)
    ).json();
    const target = list.find((s) => !s.current);
    expect((await call("DELETE", `/account/sessions/${target?.id}`, user)).statusCode).toBe(204);
    const revoked = await t.app.inject({
      method: "GET",
      url: "/api/v1/account",
      headers: { authorization: `Bearer ${second.sessionToken}` },
    });
    expect(revoked.statusCode).toBe(401);

    const strangerSessions: { id: string }[] = (
      await call("GET", "/account/sessions", stranger)
    ).json();
    const foreign = await call("DELETE", `/account/sessions/${strangerSessions[0]?.id}`, user);
    expect(foreign.statusCode).toBe(404);
  });
});

describe("events", () => {
  test("lists only own events, newest first", async () => {
    const user = await registerAndLogin(t);
    await registerAndLogin(t);
    t.clock.advance(MINUTE);
    await loginRaw(user.email, randomBase64(32));
    const res = await call("GET", "/account/events", user);
    expect(res.json().map((e: { type: string }) => e.type)).toEqual([
      "login_failed",
      "login_success",
    ]);
  });
});

describe("settings", () => {
  test("returns defaults and saves valid settings", async () => {
    const user = await registerAndLogin(t);
    expect((await call("GET", "/account/settings", user)).json()).toEqual({
      defaultUriMatch: "domain",
      lockTimeoutMinutes: 15,
    });
    const next = { defaultUriMatch: "host", lockTimeoutMinutes: 5 };
    expect((await call("PUT", "/account/settings", user, next)).json()).toEqual(next);
    expect((await call("GET", "/account", user)).json().settings).toEqual(next);
  });

  test("rejects invalid settings", async () => {
    const user = await registerAndLogin(t);
    const res = await call("PUT", "/account/settings", user, {
      defaultUriMatch: "exact",
      lockTimeoutMinutes: 0,
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("export authorization", () => {
  test("requires re-authentication and is logged", async () => {
    const user = await registerAndLogin(t);
    expect((await call("POST", "/account/export-auth", user)).statusCode).toBe(204);
    t.clock.advance(6 * MINUTE);
    expect((await call("POST", "/account/export-auth", user)).statusCode).toBe(403);
    const events = await t.db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.userId, user.userId));
    expect(events.filter((e) => e.type === "export")).toHaveLength(1);
  });
});

describe("account deletion", () => {
  test("requires re-authentication and removes the user", async () => {
    const user = await registerAndLogin(t);
    expect((await call("DELETE", "/account", user)).statusCode).toBe(204);
    expect(await t.db.query.users.findFirst({ where: eq(users.id, user.userId) })).toBeUndefined();
    expect((await loginRaw(user.email, user.authKey)).statusCode).toBe(401);
    const anonymous = await t.db.select().from(securityEvents).where(isNull(securityEvents.userId));
    expect(anonymous.map((e) => e.type)).toEqual(["account_deleted"]);
  });

  test("is refused after the re-authentication window", async () => {
    const user = await registerAndLogin(t);
    t.clock.advance(6 * MINUTE);
    expect((await call("DELETE", "/account", user)).statusCode).toBe(403);
  });

  test("the last administrator cannot delete their account", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    expect((await call("DELETE", "/account", admin)).statusCode).toBe(409);
  });

  test("concurrent deletions by two administrators leave exactly one", async () => {
    const a = await registerAndLogin(t, { role: "admin" });
    const b = await registerAndLogin(t, { role: "admin" });
    const codes = (
      await Promise.all([call("DELETE", "/account", a), call("DELETE", "/account", b)])
    )
      .map((r) => r.statusCode)
      .sort();
    expect(codes).toEqual([204, 409]);
    expect(await t.db.select().from(users).where(eq(users.role, "admin"))).toHaveLength(1);
  });
});
