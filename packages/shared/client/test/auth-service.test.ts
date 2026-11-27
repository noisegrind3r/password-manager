import { unlockAccount } from "@pm/crypto";
import { describe, expect, test } from "vitest";
import { AuthService, createApiClient, memoryTokenStore } from "../src/index";
import { currentCode, DEVICE, enableTotp, PASSWORD, uniqueEmail, useServer } from "./helpers";

const env = useServer();

function setup() {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: env.server.baseUrl, tokenStore: tokens });
  return { tokens, api, auth: new AuthService(api, tokens) };
}

async function registered(auth: AuthService) {
  const email = uniqueEmail();
  await auth.register(email, PASSWORD, await env.server.createInvite());
  return email;
}

describe("AuthService", () => {
  test("registers and logs in without 2FA; the returned encKey unlocks the account", async () => {
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    const result = await auth.login(email, PASSWORD, DEVICE);
    expect(result.status).toBe("ok");
    expect(tokens.get()).toBeTruthy();
    const { account } = await api.sync();
    expect(() => unlockAccount(result.encKey, account)).not.toThrow();
  });

  test("a wrong password is rejected and stores no token", async () => {
    const { auth, tokens } = setup();
    const email = await registered(auth);
    await expect(auth.login(email, "wrong password entirely", DEVICE)).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(tokens.get()).toBeNull();
  });

  test("logs in with TOTP and with a recovery code", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    const { secret, recoveryCodes } = await enableTotp(api, env.serverClock);
    await auth.logout();

    const totp = await auth.login(email, PASSWORD, DEVICE);
    if (totp.status !== "two_factor_required") throw new Error("expected a challenge");
    expect(totp.methods).toEqual(["totp", "recovery"]);
    await auth.completeTwoFactor(totp.challengeToken, {
      method: "totp",
      code: await currentCode(secret, env.serverClock),
    });
    expect((await api.account()).email).toBe(email);
    await auth.logout();

    const recovery = await auth.login(email, PASSWORD, DEVICE);
    if (recovery.status !== "two_factor_required") throw new Error("expected a challenge");
    await auth.completeTwoFactor(recovery.challengeToken, {
      method: "recovery",
      code: recoveryCodes[0] ?? "",
    });
    expect((await api.account()).twoFactor.recoveryCodesRemaining).toBe(9);
  });

  test("re-authenticates after the window expires", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    env.serverClock.now += 6 * 60_000;
    await expect(api.totpSetup()).rejects.toMatchObject({ code: "reauth_required" });
    expect(await auth.reauth(email, PASSWORD)).toEqual({ status: "ok" });
    await expect(api.totpSetup()).resolves.toMatchObject({ secret: expect.any(String) });
  });

  test("changes the master password", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    const login = await auth.login(email, PASSWORD, DEVICE);
    const keys = unlockAccount(login.encKey, (await api.sync()).account);
    const protectedUserKey = await auth.changePassword("a brand new master password", keys.userKey);
    expect((await api.sync()).account.protectedUserKey).toBe(protectedUserKey);
    await auth.logout();
    await expect(auth.login(email, PASSWORD, DEVICE)).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect((await auth.login(email, "a brand new master password", DEVICE)).status).toBe("ok");
  });

  test("logout revokes the server session and clears the token", async () => {
    const { auth, tokens } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    const token = tokens.get();
    await auth.logout();
    expect(tokens.get()).toBeNull();
    const stale = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(token),
    });
    await expect(stale.account()).rejects.toMatchObject({ code: "session_expired" });
  });
});
