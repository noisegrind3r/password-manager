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

/** login() no longer stores the token: the caller (VaultStore) adopts it. */
async function loginAndStore(
  auth: AuthService,
  tokens: ReturnType<typeof memoryTokenStore>,
  email: string,
  password = PASSWORD,
) {
  const result = await auth.login(email, password, DEVICE);
  if (result.status === "ok") tokens.set(result.sessionToken);
  return result;
}

describe("AuthService", () => {
  test("registers and logs in without 2FA; the returned encKey unlocks the account", async () => {
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    const result = await auth.login(email, PASSWORD, DEVICE);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.sessionToken).toEqual(expect.any(String));
    expect(tokens.get()).toBeNull(); // the caller decides whether to adopt the token
    tokens.set(result.sessionToken);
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
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    await loginAndStore(auth, tokens, email);
    const { secret, recoveryCodes } = await enableTotp(api, env.serverClock);
    await auth.logout();

    const totp = await auth.login(email, PASSWORD, DEVICE);
    if (totp.status !== "two_factor_required") throw new Error("expected a challenge");
    expect(totp.methods).toEqual(["totp", "recovery"]);
    const totpToken = await auth.completeTwoFactor(totp.challengeToken, {
      method: "totp",
      code: await currentCode(secret, env.serverClock),
    });
    expect(tokens.get()).toBeNull();
    tokens.set(totpToken);
    expect((await api.account()).email).toBe(email);
    await auth.logout();

    const recovery = await auth.login(email, PASSWORD, DEVICE);
    if (recovery.status !== "two_factor_required") throw new Error("expected a challenge");
    tokens.set(
      await auth.completeTwoFactor(recovery.challengeToken, {
        method: "recovery",
        code: recoveryCodes[0] ?? "",
      }),
    );
    expect((await api.account()).twoFactor.recoveryCodesRemaining).toBe(9);
  });

  test("re-authenticates after the window expires", async () => {
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    await loginAndStore(auth, tokens, email);
    env.serverClock.now += 6 * 60_000;
    await expect(api.totpSetup()).rejects.toMatchObject({ code: "reauth_required" });
    expect(await auth.reauth(email, PASSWORD)).toEqual({ status: "ok" });
    await expect(api.totpSetup()).resolves.toMatchObject({ secret: expect.any(String) });
  });

  test("changes the master password", async () => {
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    const login = await loginAndStore(auth, tokens, email);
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
    await loginAndStore(auth, tokens, email);
    const token = tokens.get();
    await auth.logout();
    expect(tokens.get()).toBeNull();
    const stale = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(token),
    });
    await expect(stale.account()).rejects.toMatchObject({ code: "session_expired" });
  });

  test("logout of a given token leaves a different stored token in place", async () => {
    const { auth, tokens, api } = setup();
    const email = await registered(auth);
    const first = await auth.login(email, PASSWORD, DEVICE);
    const second = await loginAndStore(auth, tokens, email);
    if (first.status !== "ok" || second.status !== "ok") throw new Error("expected ok");
    await auth.logout(first.sessionToken);
    expect(tokens.get()).toBe(second.sessionToken);
    await expect(api.account()).resolves.toMatchObject({ email });
    const stale = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(first.sessionToken),
    });
    await expect(stale.account()).rejects.toMatchObject({ code: "session_expired" });
  });

  test("logout keeps a token another tab stored while the request was in flight", async () => {
    const tokens = memoryTokenStore();
    const api = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: tokens,
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (String(input).endsWith("/auth/logout")) tokens.set("from-another-tab");
        return response;
      },
    });
    const auth = new AuthService(api, tokens);
    const email = await registered(auth);
    await loginAndStore(auth, tokens, email);
    await auth.logout();
    expect(tokens.get()).toBe("from-another-tab");
  });

  test("register reports a synchronous failure as a rejection", async () => {
    const { auth } = setup();
    let promise: Promise<unknown> | undefined;
    expect(() => {
      promise = auth.register(uniqueEmail(), undefined as unknown as string, "invite");
    }).not.toThrow();
    await expect(promise).rejects.toBeInstanceOf(TypeError);
  });
});
