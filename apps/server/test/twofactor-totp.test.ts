import { count, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { instanceSettings, recoveryCodes, totpSecrets } from "../src/db/schema";
import {
  currentTotp,
  enableTotp,
  MINUTE,
  registerAndLogin,
  startTwoFactorLogin,
  type TestUser,
  useTestApp,
  wrongTotp,
} from "./helpers";

const t = useTestApp();
const post = (url: string, user: TestUser | null, payload?: object) =>
  t.app.inject({ method: "POST", url: `/api/v1${url}`, headers: user?.headers, payload });
const twoFactor = (payload: object) => post("/auth/2fa", null, payload);
const account = async (user: TestUser) =>
  (await t.app.inject({ method: "GET", url: "/api/v1/account", headers: user.headers })).json();

describe("TOTP management", () => {
  test("setting up TOTP requires a recent re-authentication", async () => {
    const user = await registerAndLogin(t);
    t.clock.advance(6 * MINUTE);
    const denied = await post("/2fa/totp/setup", user);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("reauth_required");
    const reauth = await post("/account/reauth", user, { authKey: user.authKey });
    expect(reauth.json()).toEqual({ status: "ok" });
    const setup = await post("/2fa/totp/setup", user);
    expect(setup.statusCode).toBe(200);
    expect(setup.json().otpauthUri).toMatch(/^otpauth:\/\/totp\//);
  });

  test("a wrong code is refused, a correct one enables TOTP and returns recovery codes", async () => {
    const user = await registerAndLogin(t);
    const { secret } = (await post("/2fa/totp/setup", user)).json();
    const wrong = await post("/2fa/totp/confirm", user, { code: wrongTotp(t, secret) });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().code).toBe("invalid_two_factor");
    const ok = await post("/2fa/totp/confirm", user, { code: currentTotp(t, secret) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().recoveryCodes).toHaveLength(10);
    expect((await account(user)).twoFactor).toMatchObject({
      totp: true,
      recoveryCodesRemaining: 10,
    });
  });

  test("concurrent confirms with one code enable TOTP once and create exactly 10 codes", async () => {
    const user = await registerAndLogin(t);
    const { secret } = (await post("/2fa/totp/setup", user)).json();
    const code = currentTotp(t, secret);
    const results = await Promise.all([
      post("/2fa/totp/confirm", user, { code }),
      post("/2fa/totp/confirm", user, { code }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const [row] = await t.db
      .select({ total: count() })
      .from(recoveryCodes)
      .where(eq(recoveryCodes.userId, user.userId));
    expect(row?.total).toBe(10);
  });

  test("the stored TOTP secret is encrypted", async () => {
    const user = await registerAndLogin(t);
    const { secret } = (await post("/2fa/totp/setup", user)).json();
    const stored = await t.db.query.totpSecrets.findFirst({
      where: eq(totpSecrets.userId, user.userId),
    });
    expect(stored?.encryptedSecret).toBeTruthy();
    expect(stored?.encryptedSecret).not.toBe(secret);
  });

  test("TOTP setup cannot be restarted once enabled", async () => {
    const user = await registerAndLogin(t);
    await enableTotp(t, user);
    expect((await post("/2fa/totp/setup", user)).statusCode).toBe(409);
  });

  test("disabling TOTP removes the second factor and the recovery codes", async () => {
    const user = await registerAndLogin(t);
    await enableTotp(t, user);
    const res = await t.app.inject({
      method: "DELETE",
      url: "/api/v1/2fa/totp",
      headers: user.headers,
    });
    expect(res.statusCode).toBe(204);
    expect((await account(user)).twoFactor).toEqual({
      totp: false,
      webauthn: [],
      recoveryCodesRemaining: 0,
    });
    const relogin = await post("/auth/login", null, {
      email: user.email,
      authKey: user.authKey,
      deviceName: "d",
      deviceType: "web",
    });
    expect(relogin.json().status).toBe("ok");
  });

  test("the last factor cannot be removed when the administrator requires 2FA", async () => {
    const user = await registerAndLogin(t);
    await enableTotp(t, user);
    await t.db
      .insert(instanceSettings)
      .values({ id: 1, require2fa: true })
      .onConflictDoUpdate({ target: instanceSettings.id, set: { require2fa: true } });
    const res = await t.app.inject({
      method: "DELETE",
      url: "/api/v1/2fa/totp",
      headers: user.headers,
    });
    expect(res.statusCode).toBe(409);
  });
});

describe("login with a second factor", () => {
  test("login requires the second factor once TOTP is enabled", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    const challenge = await startTwoFactorLogin(t, user);
    expect(challenge.methods).toEqual(["totp", "recovery"]);
    const res = await twoFactor({
      method: "totp",
      challengeToken: challenge.challengeToken,
      code: currentTotp(t, secret),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", userId: user.userId });
  });

  test("rejects a TOTP code that was already used", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    const a = await startTwoFactorLogin(t, user);
    const b = await startTwoFactorLogin(t, user);
    const code = currentTotp(t, secret);
    const first = await twoFactor({ method: "totp", challengeToken: a.challengeToken, code });
    expect(first.statusCode).toBe(200);
    const replay = await twoFactor({ method: "totp", challengeToken: b.challengeToken, code });
    expect(replay.statusCode).toBe(401);
    t.clock.advance(30_000);
    const next = await twoFactor({
      method: "totp",
      challengeToken: b.challengeToken,
      code: currentTotp(t, secret),
    });
    expect(next.statusCode).toBe(200);
  });

  test("a challenge allows at most five attempts", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    const { challengeToken } = await startTwoFactorLogin(t, user);
    for (let i = 0; i < 5; i++) {
      await twoFactor({ method: "totp", challengeToken, code: wrongTotp(t, secret) });
    }
    const res = await twoFactor({ method: "totp", challengeToken, code: currentTotp(t, secret) });
    expect(res.statusCode).toBe(401);
  });

  test("a challenge expires after five minutes", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    const { challengeToken } = await startTwoFactorLogin(t, user);
    t.clock.advance(6 * MINUTE);
    const res = await twoFactor({ method: "totp", challengeToken, code: currentTotp(t, secret) });
    expect(res.statusCode).toBe(401);
  });

  test("recovery codes work once and tolerate case and dashes", async () => {
    const user = await registerAndLogin(t);
    const { recoveryCodes } = await enableTotp(t, user);
    const code = recoveryCodes[0] ?? "";
    const sloppy = code.toUpperCase().replaceAll("-", "");
    const first = await startTwoFactorLogin(t, user);
    expect(
      (await twoFactor({ method: "recovery", challengeToken: first.challengeToken, code: sloppy }))
        .statusCode,
    ).toBe(200);
    const second = await startTwoFactorLogin(t, user);
    expect(
      (await twoFactor({ method: "recovery", challengeToken: second.challengeToken, code }))
        .statusCode,
    ).toBe(401);
    expect((await account(user)).twoFactor.recoveryCodesRemaining).toBe(9);
  });

  test("regenerating recovery codes invalidates the old ones", async () => {
    const user = await registerAndLogin(t);
    const { recoveryCodes: old } = await enableTotp(t, user);
    const regenerated = await post("/2fa/recovery/regenerate", user);
    expect(regenerated.statusCode).toBe(200);
    const fresh: string[] = regenerated.json().recoveryCodes;
    expect(fresh).toHaveLength(10);
    const a = await startTwoFactorLogin(t, user);
    expect(
      (await twoFactor({ method: "recovery", challengeToken: a.challengeToken, code: old[0] }))
        .statusCode,
    ).toBe(401);
    const b = await startTwoFactorLogin(t, user);
    expect(
      (await twoFactor({ method: "recovery", challengeToken: b.challengeToken, code: fresh[0] }))
        .statusCode,
    ).toBe(200);
  });
});

describe("re-authentication", () => {
  test("with 2FA enabled it needs the second factor, through its own challenge kind", async () => {
    const user = await registerAndLogin(t);
    const { secret } = await enableTotp(t, user);
    t.clock.advance(6 * MINUTE);
    const reauth = await post("/account/reauth", user, { authKey: user.authKey });
    expect(reauth.json()).toMatchObject({
      status: "two_factor_required",
      methods: ["totp", "recovery"],
    });
    const { challengeToken } = reauth.json();
    const misuse = await twoFactor({
      method: "totp",
      challengeToken,
      code: currentTotp(t, secret),
    });
    expect(misuse.statusCode).toBe(401);
    const ok = await post("/account/reauth/2fa", user, {
      method: "totp",
      challengeToken,
      code: currentTotp(t, secret),
    });
    expect(ok.json()).toEqual({ status: "ok" });
    expect((await post("/2fa/recovery/regenerate", user)).statusCode).toBe(200);
  });

  test("a wrong authKey is refused", async () => {
    const user = await registerAndLogin(t);
    const res = await post("/account/reauth", user, { authKey: user.registration.publicKey });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("invalid_credentials");
  });
});
