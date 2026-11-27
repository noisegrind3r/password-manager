import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { authChallenges, instanceSettings, sessions } from "../src/db/schema";
import { toLoggableError } from "../src/http/errors";
import {
  currentTotp,
  enableTotp,
  login,
  MINUTE,
  randomBase64,
  registerAndLogin,
  startTwoFactorLogin,
  type TestUser,
  useTestApp,
  wrongTotp,
} from "./helpers";

const t = useTestApp();
const call = (
  method: "GET" | "PUT" | "POST" | "DELETE",
  url: string,
  user: TestUser | null,
  payload?: object,
) => t.app.inject({ method, url: `/api/v1${url}`, headers: user?.headers, payload });

describe("second-factor throttle", () => {
  test("failed codes are counted per account across fresh login challenges", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    let failures = 0;
    while (failures < 10) {
      const challenge = await startTwoFactorLogin(t, user);
      for (let i = 0; i < 3 && failures < 10; i++, failures++) {
        const res = await call("POST", "/auth/2fa", null, {
          challengeToken: challenge.challengeToken,
          method: "totp",
          code: wrongTotp(t, secret),
        });
        expect(res.statusCode).toBe(401);
      }
    }
    const fresh = await startTwoFactorLogin(t, user);
    const blocked = await call("POST", "/auth/2fa", null, {
      challengeToken: fresh.challengeToken,
      method: "totp",
      code: currentTotp(t, secret),
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe("rate_limited");

    t.clock.advance(16 * MINUTE);
    const again = await startTwoFactorLogin(t, user);
    const ok = await call("POST", "/auth/2fa", null, {
      challengeToken: again.challengeToken,
      method: "totp",
      code: currentTotp(t, secret),
    });
    expect(ok.statusCode).toBe(200);
  });

  test("wrong codes at TOTP confirmation count toward the limit", async () => {
    const user = await registerAndLogin(t);
    const setup = (await call("POST", "/2fa/totp/setup", user)).json();
    for (let i = 0; i < 10; i++) {
      const res = await call("POST", "/2fa/totp/confirm", user, {
        code: wrongTotp(t, setup.secret),
      });
      expect(res.statusCode).toBe(401);
    }
    const events = (await call("GET", "/account/events?limit=50", user)).json();
    expect(events.filter((e: { type: string }) => e.type === "2fa_failed")).toHaveLength(10);
  });
});

describe("admin hardening", () => {
  test("destructive and privilege-granting actions need a recent re-authentication", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const victim = await registerAndLogin(t);
    t.clock.advance(6 * MINUTE);

    const del = await call("DELETE", `/admin/users/${victim.userId}`, admin);
    expect(del.statusCode).toBe(403);
    expect(del.json().code).toBe("reauth_required");
    expect((await call("POST", `/admin/users/${victim.userId}/disable`, admin)).statusCode).toBe(
      403,
    );
    const adminInvite = await call("POST", "/admin/invites", admin, { role: "admin" });
    expect(adminInvite.statusCode).toBe(403);
    expect(adminInvite.json().code).toBe("reauth_required");
    const settings = await call("PUT", "/admin/settings", admin, {
      registrationMode: "invite",
      require2fa: false,
    });
    expect(settings.statusCode).toBe(403);

    const userInvite = await call("POST", "/admin/invites", admin, { role: "user" });
    expect(userInvite.statusCode).toBe(201);

    await call("POST", "/account/reauth", admin, { authKey: admin.authKey });
    expect((await call("DELETE", `/admin/users/${victim.userId}`, admin)).statusCode).toBe(204);
  });

  test("deleting a user as an admin logs an anonymized event", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const victim = await registerAndLogin(t);
    expect((await call("DELETE", `/admin/users/${victim.userId}`, admin)).statusCode).toBe(204);
    const rows = await t.db.query.securityEvents.findMany({
      where: (e, { eq: same }) => same(e.type, "account_deleted"),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBeNull();
  });

  test("admin routes respect require2fa", async () => {
    const admin = await registerAndLogin(t, { role: "admin" });
    const set = await call("PUT", "/admin/settings", admin, {
      registrationMode: "invite",
      require2fa: true,
    });
    expect(set.statusCode).toBe(200);
    const denied = await call("GET", "/admin/users", admin);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("two_factor_setup_required");
    await enableTotp(t, admin);
    expect((await call("GET", "/admin/users", admin)).statusCode).toBe(200);
    expect(await t.db.select().from(instanceSettings)).toHaveLength(1);
  });
});

describe("account", () => {
  test("a password change drops pending login challenges", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    const challenge = await startTwoFactorLogin(t, user);
    const next = {
      kdfSalt: randomBase64(16),
      kdfParams: { m: 65536, t: 3, p: 1 },
      authKey: randomBase64(32),
      protectedUserKey: randomBase64(73),
    };
    const changed = await call("PUT", "/account/password", user, next);
    expect(changed.statusCode).toBe(204);
    expect(await t.db.select().from(authChallenges)).toHaveLength(0);
    const res = await call("POST", "/auth/2fa", null, {
      challengeToken: challenge.challengeToken,
      method: "totp",
      code: currentTotp(t, secret),
    });
    expect(res.statusCode).toBe(401);
  });

  test("expired sessions are not listed", async () => {
    const user = await registerAndLogin(t);
    const other = await login(t, user.email, user.authKey);
    expect(other.status).toBe("ok");
    expect((await call("GET", "/account/sessions", user)).json()).toHaveLength(2);
    const [row] = await t.db.select().from(sessions).where(eq(sessions.userId, user.userId));
    const others = (await t.db.select().from(sessions)).filter((s) => s.id !== row?.id);
    const target = others[0] ?? row;
    if (!target) throw new Error("no session");
    await t.db
      .update(sessions)
      .set({ expiresAt: new Date(t.clock.now().getTime() - 1000) })
      .where(eq(sessions.id, target.id));
    const listed = (await call("GET", "/account/sessions", user)).json();
    expect(listed).toHaveLength(1);
  });
});

describe("error logging", () => {
  test("query errors are logged without bound parameters", () => {
    const cause = Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
    });
    const err = Object.assign(new Error("Failed query: insert ... encrypted-blob-value"), {
      name: "DrizzleQueryError",
      params: ["secret-param"],
      cause,
    });
    const logged = JSON.stringify(toLoggableError(err));
    expect(logged).not.toContain("secret-param");
    expect(logged).not.toContain("encrypted-blob-value");
    expect(logged).toContain("DrizzleQueryError");
    expect(logged).toContain("23505");
  });

  test("errors without a cause keep their message", () => {
    expect(toLoggableError(new Error("boom"))).toMatchObject({ name: "Error", message: "boom" });
  });
});
