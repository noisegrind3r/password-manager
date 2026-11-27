import { and, eq, isNull } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { users } from "../src/db/schema";
import {
  enableTotp,
  login,
  registerAndLogin,
  registrationBody,
  type TestUser,
  useTestApp,
} from "./helpers";

const t = useTestApp();
const call = (
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  user: TestUser,
  payload?: object,
) => t.app.inject({ method, url: `/api/v1${url}`, headers: user.headers, payload });
const loginRaw = (email: string, authKey: string) =>
  t.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, authKey, deviceName: "d", deviceType: "web" },
  });

type Response = Awaited<ReturnType<typeof call>>;

/**
 * Starts both requests while the admin rows are locked by this test, so both pass authentication
 * before either can change anything, then releases the lock and lets them race for real.
 */
async function bothAtOnce(first: () => Promise<Response>, second: () => Promise<Response>) {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked: () => void = () => {};
  const lockTaken = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const blocker = t.db.transaction(async (tx) => {
    await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "admin"), isNull(users.disabledAt)))
      .for("update");
    locked();
    await held;
  });
  await lockTaken;
  const pending = Promise.all([first(), second()]);
  await new Promise((resolve) => setTimeout(resolve, 300));
  release();
  await blocker;
  return pending;
}

describe("admin", () => {
  test("only administrators can use admin endpoints", async () => {
    const user = await registerAndLogin(t);
    for (const url of ["/admin/users", "/admin/invites", "/admin/settings"]) {
      const res = await call("GET", url, user);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("forbidden");
    }
  });

  test("invites: create, list without the token, register, delete", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const created = await call("POST", "/admin/invites", admin, { email: "New@Example.com" });
    expect(created.statusCode).toBe(201);
    const invite = created.json();
    expect(invite).toMatchObject({ email: "new@example.com", role: "user", usedAt: null });
    expect(typeof invite.token).toBe("string");

    const list = (await call("GET", "/admin/invites", admin)).json();
    expect(list.map((i: { id: string }) => i.id)).toContain(invite.id);
    expect(list.every((i: Record<string, unknown>) => !("token" in i))).toBe(true);

    const reg = await t.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: registrationBody("new@example.com", invite.token),
    });
    expect(reg.statusCode).toBe(201);
    expect((await call("DELETE", `/admin/invites/${invite.id}`, admin)).statusCode).toBe(404);

    const spare = (await call("POST", "/admin/invites", admin, {})).json();
    expect((await call("DELETE", `/admin/invites/${spare.id}`, admin)).statusCode).toBe(204);
  });

  test("lists users with 2FA status and last activity", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const user = await registerAndLogin(t);
    await enableTotp(t, user);
    const list = (await call("GET", "/admin/users", admin)).json();
    const entry = list.find((u: { id: string }) => u.id === user.userId);
    expect(entry).toMatchObject({
      email: user.email,
      role: "user",
      twoFactorEnabled: true,
      disabledAt: null,
    });
    expect(entry.lastActiveAt).not.toBeNull();
  });

  test("disabling revokes sessions and blocks login; enabling restores it", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const user = await registerAndLogin(t);
    expect((await call("POST", `/admin/users/${user.userId}/disable`, admin)).statusCode).toBe(204);
    expect((await call("GET", "/account", user)).statusCode).toBe(401);
    expect((await loginRaw(user.email, user.authKey)).json().code).toBe("account_disabled");
    expect((await call("POST", `/admin/users/${user.userId}/enable`, admin)).statusCode).toBe(204);
    expect((await login(t, user.email, user.authKey)).status).toBe("ok");
  });

  test("administrators cannot disable or delete themselves", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    expect((await call("POST", `/admin/users/${admin.userId}/disable`, admin)).statusCode).toBe(
      409,
    );
    expect((await call("DELETE", `/admin/users/${admin.userId}`, admin)).statusCode).toBe(409);
  });

  test("two administrators disabling each other concurrently leave one active", async () => {
    const a = await registerAndLogin(t, { role: "admin" });
    const b = await registerAndLogin(t, { role: "admin" });
    const results = await bothAtOnce(
      () => call("POST", `/admin/users/${b.userId}/disable`, a),
      () => call("POST", `/admin/users/${a.userId}/disable`, b),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    const survivor = results[0]?.statusCode === 204 ? a : b;
    const list: { role: string; disabledAt: string | null }[] = (
      await call("GET", "/admin/users", survivor)
    ).json();
    expect(list.filter((u) => u.role === "admin" && !u.disabledAt)).toHaveLength(1);
  });

  test("two administrators deleting each other concurrently leave one", async () => {
    const a = await registerAndLogin(t, { role: "admin" });
    const b = await registerAndLogin(t, { role: "admin" });
    const results = await bothAtOnce(
      () => call("DELETE", `/admin/users/${b.userId}`, a),
      () => call("DELETE", `/admin/users/${a.userId}`, b),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 409]);
  });

  test("deletes a user", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const user = await registerAndLogin(t);
    expect((await call("DELETE", `/admin/users/${user.userId}`, admin)).statusCode).toBe(204);
    expect((await loginRaw(user.email, user.authKey)).statusCode).toBe(401);
    expect((await call("DELETE", `/admin/users/${user.userId}`, admin)).statusCode).toBe(404);
  });

  test("instance settings: defaults, require 2FA, open registration refused", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    expect((await call("GET", "/admin/settings", admin)).json()).toEqual({
      registrationMode: "invite",
      require2fa: false,
    });
    const next = { registrationMode: "invite", require2fa: true };
    expect((await call("PUT", "/admin/settings", admin, next)).json()).toEqual(next);
    await enableTotp(t, admin); // require2fa now also gates the admin routes
    const open = await call("PUT", "/admin/settings", admin, {
      registrationMode: "open",
      require2fa: false,
    });
    expect(open.statusCode).toBe(400);
    expect(open.json().code).toBe("validation_error");
  });
});
