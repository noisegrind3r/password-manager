import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { webauthnCredentials } from "../src/db/schema";
import {
  login,
  registerAndLogin,
  registerAuthenticator,
  startTwoFactorLogin,
  type TestUser,
  useTestApp,
} from "./helpers";
import { SoftAuthenticator } from "./soft-authenticator";

const t = useTestApp();
const post = (url: string, user: TestUser | null, payload?: object) =>
  t.app.inject({ method: "POST", url: `/api/v1${url}`, headers: user?.headers, payload });

describe("WebAuthn", () => {
  test("registers an authenticator and lists it", async () => {
    const user = await registerAndLogin(t);
    const options = await post("/2fa/webauthn/options", user);
    expect(options.json()).toMatchObject({ rp: { id: "localhost" }, excludeCredentials: [] });
    const authenticator = new SoftAuthenticator();
    const verify = await post("/2fa/webauthn/verify", user, {
      name: "YubiKey 5",
      attestation: authenticator.register(options.json()),
    });
    expect(verify.statusCode).toBe(200);
    expect(verify.json().recoveryCodes).toHaveLength(10);
    const account = await t.app.inject({
      method: "GET",
      url: "/api/v1/account",
      headers: user.headers,
    });
    expect(account.json().twoFactor.webauthn).toMatchObject([
      { name: "YubiKey 5", lastUsedAt: null },
    ]);
  });

  test("login offers WebAuthn and accepts a valid assertion", async () => {
    const user = await registerAndLogin(t);
    const { authenticator } = await registerAuthenticator(t, user);
    const challenge = await startTwoFactorLogin(t, user);
    expect(challenge.methods).toEqual(["webauthn", "recovery"]);
    const options = challenge.webauthnOptions as {
      challenge: string;
      allowCredentials: { id: string }[];
    };
    expect(options.allowCredentials.map((c) => c.id)).toEqual([
      authenticator.credentialIdBase64Url,
    ]);
    const res = await post("/auth/2fa", null, {
      method: "webauthn",
      challengeToken: challenge.challengeToken,
      assertion: authenticator.authenticate(options),
    });
    expect(res.statusCode).toBe(200);
    const [stored] = await t.db
      .select()
      .from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, user.userId));
    expect(stored?.signCount).toBe(1);
    expect(stored?.lastUsedAt).not.toBeNull();
  });

  test("rejects an assertion signed for another challenge", async () => {
    const user = await registerAndLogin(t);
    const { authenticator } = await registerAuthenticator(t, user);
    const first = await startTwoFactorLogin(t, user);
    const second = await startTwoFactorLogin(t, user);
    const res = await post("/auth/2fa", null, {
      method: "webauthn",
      challengeToken: second.challengeToken,
      assertion: authenticator.authenticate(first.webauthnOptions as { challenge: string }),
    });
    expect(res.statusCode).toBe(401);
  });

  test("rejects a stale signature counter (cloned authenticator)", async () => {
    const user = await registerAndLogin(t);
    const { authenticator } = await registerAuthenticator(t, user);
    const first = await startTwoFactorLogin(t, user);
    const ok = await post("/auth/2fa", null, {
      method: "webauthn",
      challengeToken: first.challengeToken,
      assertion: authenticator.authenticate(first.webauthnOptions as { challenge: string }),
    });
    expect(ok.statusCode).toBe(200);
    authenticator.setCounter(0); // next assertion carries counter 1 again
    const second = await startTwoFactorLogin(t, user);
    const res = await post("/auth/2fa", null, {
      method: "webauthn",
      challengeToken: second.challengeToken,
      assertion: authenticator.authenticate(second.webauthnOptions as { challenge: string }),
    });
    expect(res.statusCode).toBe(401);
    const [stored] = await t.db
      .select()
      .from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, user.userId));
    expect(stored?.signCount).toBe(1);
  });

  test("rejects a credential that belongs to another user", async () => {
    const alice = await registerAndLogin(t);
    const bob = await registerAndLogin(t);
    const { authenticator: aliceKey } = await registerAuthenticator(t, alice);
    await registerAuthenticator(t, bob);
    const challenge = await startTwoFactorLogin(t, bob);
    const res = await post("/auth/2fa", null, {
      method: "webauthn",
      challengeToken: challenge.challengeToken,
      assertion: aliceKey.authenticate(challenge.webauthnOptions as { challenge: string }),
    });
    expect(res.statusCode).toBe(401);
  });

  test("verification without pending options fails", async () => {
    const user = await registerAndLogin(t);
    const res = await post("/2fa/webauthn/verify", user, {
      name: "Key",
      attestation: new SoftAuthenticator().register({ challenge: "AAAA" }),
    });
    expect(res.statusCode).toBe(401);
  });

  test("registering the same authenticator twice is a conflict", async () => {
    const user = await registerAndLogin(t);
    const { authenticator } = await registerAuthenticator(t, user);
    const options = await post("/2fa/webauthn/options", user);
    expect(options.json().excludeCredentials).toHaveLength(1);
    const res = await post("/2fa/webauthn/verify", user, {
      name: "Again",
      attestation: authenticator.register(options.json()),
    });
    expect(res.statusCode).toBe(409);
  });

  test("deleting the only authenticator turns 2FA off", async () => {
    const user = await registerAndLogin(t);
    await registerAuthenticator(t, user);
    const [stored] = await t.db
      .select()
      .from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, user.userId));
    const res = await t.app.inject({
      method: "DELETE",
      url: `/api/v1/2fa/webauthn/${stored?.id}`,
      headers: user.headers,
    });
    expect(res.statusCode).toBe(204);
    expect((await login(t, user.email, user.authKey)).status).toBe("ok");
  });
});
