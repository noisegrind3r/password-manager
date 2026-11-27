import { createAccount, deriveLoginKeys } from "@pm/crypto";
import { describe, expect, test } from "vitest";
import {
  ApiError,
  createApiClient,
  isApiError,
  localStorageTokenStore,
  memoryTokenStore,
  NetworkError,
} from "../src/index";
import { useServer } from "./helpers";

const env = useServer();
const client = (token: string | null = null) => {
  const tokens = memoryTokenStore(token);
  return { tokens, api: createApiClient({ baseUrl: env.server.baseUrl, tokenStore: tokens }) };
};

async function registerAndLogin() {
  const { api, tokens } = client();
  const email = "alice@example.com";
  const { material } = createAccount("correct horse battery staple 1");
  await api.register({ email, ...material, inviteToken: await env.server.createInvite() });
  const pre = await api.prelogin(email);
  const { authKey } = deriveLoginKeys("correct horse battery staple 1", pre.kdfSalt, pre.kdfParams);
  const login = await api.login({ email, authKey, deviceName: "Vitest", deviceType: "web" });
  if (login.status !== "ok") throw new Error("expected ok");
  tokens.set(login.sessionToken);
  return { api, tokens, email };
}

describe("ApiClient", () => {
  test("calls public endpoints without a token and authenticated ones with it", async () => {
    const { api } = await registerAndLogin();
    const account = await api.account();
    expect(account.email).toBe("alice@example.com");
    expect((await api.sync()).full).toBe(true);
  });

  test("maps problem documents to ApiError without the RFC fields in extra", async () => {
    const { api } = client();
    const error = await api
      .login({
        email: "ghost@example.com",
        authKey: btoa("x".repeat(32)),
        deviceName: "d",
        deviceType: "web",
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, code: "invalid_credentials" });
    expect(isApiError(error, "invalid_credentials")).toBe(true);
    expect(Object.keys((error as ApiError).extra)).not.toContain("code");
  });

  test("clears the stored token when the session has expired", async () => {
    const { api, tokens } = client("not-a-real-token");
    await expect(api.account()).rejects.toMatchObject({ code: "session_expired" });
    expect(tokens.get()).toBeNull();
  });

  test("keeps a fresher token when an older request reports session_expired", async () => {
    const tokens = memoryTokenStore("old");
    const api = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: tokens,
      // another tab logs in while this request is in flight
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        tokens.set("fresh");
        return response;
      },
    });
    await expect(api.account()).rejects.toMatchObject({ code: "session_expired" });
    expect(tokens.get()).toBe("fresh");
  });

  test("exposes Retry-After on rate limiting", async () => {
    const { api } = client();
    let limited: unknown;
    for (let i = 0; i < 40 && !limited; i++) {
      await api.prelogin(`probe${i}@example.com`).catch((e: unknown) => {
        limited = e;
      });
    }
    expect(limited).toMatchObject({ status: 429, code: "rate_limited" });
    expect((limited as ApiError).extra.retryAfter).toBeGreaterThan(0);
  });

  test("raises NetworkError when the server is unreachable", async () => {
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:1/api/v1",
      tokenStore: memoryTokenStore(),
    });
    await expect(api.prelogin("a@example.com")).rejects.toBeInstanceOf(NetworkError);
  });

  test("a request that never answers times out as a NetworkError", async () => {
    const api = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(),
      timeoutMs: 50,
      // ignores the abort signal entirely: the client must still give up
      fetch: () => new Promise<Response>(() => {}),
    });
    const started = Date.now();
    await expect(api.prelogin("a@example.com")).rejects.toBeInstanceOf(NetworkError);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test("passes an abort signal to fetch", async () => {
    let signal: AbortSignal | null | undefined;
    const api = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(),
      fetch: (input, init) => {
        signal = init?.signal;
        return fetch(input, init);
      },
    });
    await api.prelogin("a@example.com");
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  test("drops a Retry-After header that is not a number of seconds", async () => {
    const api = createApiClient({
      baseUrl: env.server.baseUrl,
      tokenStore: memoryTokenStore(),
      fetch: async () =>
        new Response(JSON.stringify({ status: 429, code: "rate_limited", title: "slow down" }), {
          status: 429,
          headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" },
        }),
    });
    const error = (await api.prelogin("a@example.com").catch((e: unknown) => e)) as ApiError;
    expect(error).toMatchObject({ status: 429, code: "rate_limited" });
    expect("retryAfter" in error.extra).toBe(false);
  });

  test("logoutToken revokes the given token, not the stored one", async () => {
    const { tokens, api } = await registerAndLogin();
    const stored = tokens.get();
    const pre = await api.prelogin("alice@example.com");
    const { authKey } = deriveLoginKeys(
      "correct horse battery staple 1",
      pre.kdfSalt,
      pre.kdfParams,
    );
    const other = await api.login({
      email: "alice@example.com",
      authKey,
      deviceName: "Other",
      deviceType: "web",
    });
    if (other.status !== "ok") throw new Error("expected ok");
    await api.logoutToken(other.sessionToken);
    expect(tokens.get()).toBe(stored);
    await expect(api.account()).resolves.toMatchObject({ email: "alice@example.com" });
    await expect(client(other.sessionToken).api.account()).rejects.toMatchObject({
      code: "session_expired",
    });
  });

  test("an ApiError does not expose the bearer token it was sent with", async () => {
    const { api } = client("secret-bearer-token-123");
    const error = (await api.account().catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(JSON.stringify(error)).not.toContain("secret-bearer-token-123");
    expect(JSON.stringify(error.extra)).not.toContain("secret-bearer-token-123");
    expect(Object.keys(error).sort()).toEqual(["code", "extra", "name", "status"]);
  });

  test("sends If-Match on item updates and returns the server conflict", async () => {
    const { api } = await registerAndLogin();
    const id = crypto.randomUUID();
    const blob = (n: number) => btoa("y".repeat(n));
    const created = await api.createItem({
      id,
      type: "note",
      folderId: null,
      encryptedItemKey: blob(73),
      encryptedData: blob(100),
    });
    const body = {
      type: "note" as const,
      folderId: null,
      encryptedItemKey: blob(73),
      encryptedData: blob(90),
    };
    const updated = await api.updateItem(id, created.revision, body);
    expect(updated.revision).toBeGreaterThan(created.revision);
    const stale = await api.updateItem(id, created.revision, body).catch((e: unknown) => e);
    expect(stale).toMatchObject({ code: "conflict" });
    expect((stale as ApiError).extra.current).toMatchObject({ id, revision: updated.revision });
  });
});

describe("TokenStore", () => {
  test("localStorageTokenStore reads, writes and removes its key", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    const store = localStorageTokenStore(storage);
    expect(store.get()).toBeNull();
    store.set("abc");
    expect(map.get("pm.session")).toBe("abc");
    store.set(null);
    expect(map.has("pm.session")).toBe(false);
  });
});
