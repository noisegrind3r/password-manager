import type {
  AccountResponse,
  AdminUser,
  BatchCreateItemsResponse,
  ChangePasswordRequest,
  CreatedInvite,
  CreateItemRequest,
  ErrorCode,
  FolderRecord,
  InstanceSettings,
  InviteInfo,
  ItemRecord,
  LoginRequest,
  LoginResponse,
  LoginSuccess,
  PreloginResponse,
  ReauthResponse,
  RecoveryCodesResponse,
  RegisterRequest,
  RegisterResponse,
  Role,
  SecurityEventInfo,
  SessionInfo,
  SyncResponse,
  TotpSetupResponse,
  TwoFactorEnabledResponse,
  TwoFactorRequest,
  UpdateItemRequest,
  UserSettings,
} from "@pm/api";
import { ApiError, NetworkError } from "./errors";
import { requestTokens } from "./request-token";
import type { TokenStore } from "./token-store";

export type ApiClientOptions = {
  /** e.g. "/api/v1" in the browser or "http://127.0.0.1:8080/api/v1" */
  baseUrl: string;
  tokenStore: TokenStore;
  fetch?: typeof fetch;
  /** Gives up on a request (including reading its body) after this long; default 30 s. */
  timeoutMs?: number;
};

type RequestOptions = {
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
  /** Sends this token instead of the stored one. */
  token?: string;
};

const DEFAULT_TIMEOUT_MS = 30_000;

const PROBLEM_FIELDS = new Set(["type", "title", "status", "code"]);
const id = (value: string) => encodeURIComponent(value);

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(options: ApiClientOptions) {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function request<T>(method: string, path: string, init: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { ...init.headers };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const token = init.auth === false ? null : (init.token ?? options.tokenStore.get());
    if (token) headers.authorization = `Bearer ${token}`;

    const signal = AbortSignal.timeout(timeoutMs);
    // Raced as well as passed to fetch, so a fetch that ignores the signal still cannot hang us.
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    aborted.catch(() => {});
    let response: Response;
    let text: string;
    try {
      response = await Promise.race([
        doFetch(`${options.baseUrl}${path}`, {
          method,
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal,
        }),
        aborted,
      ]);
      // the body read can fail too (connection dropped mid-body), so it stays inside the try
      text = await Promise.race([response.text(), aborted]);
    } catch (cause) {
      throw new NetworkError(cause);
    }

    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }

    if (!response.ok) {
      const problem = (typeof data === "object" && data !== null ? data : {}) as Record<
        string,
        unknown
      >;
      const extra: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(problem)) {
        if (!PROBLEM_FIELDS.has(key)) extra[key] = value;
      }
      const retryAfter = response.headers.get("retry-after");
      // only the delay-seconds form is exposed; an HTTP-date or garbage is dropped
      const retrySeconds = retryAfter === null ? Number.NaN : Number(retryAfter);
      if (Number.isFinite(retrySeconds)) extra.retryAfter = retrySeconds;
      const code = (
        typeof problem.code === "string" ? problem.code : "internal_error"
      ) as ErrorCode;
      const title = typeof problem.title === "string" ? problem.title : response.statusText;
      // several tabs share one stored token: only drop it if it is still the one this request used
      if (code === "session_expired" && token && options.tokenStore.get() === token) {
        options.tokenStore.set(null);
      }
      const error = new ApiError(response.status, code, title, extra);
      requestTokens.set(error, token);
      throw error;
    }
    return data as T;
  }

  return {
    // auth (public)
    prelogin: (email: string) =>
      request<PreloginResponse>("POST", "/auth/prelogin", { body: { email }, auth: false }),
    register: (body: RegisterRequest) =>
      request<RegisterResponse>("POST", "/auth/register", { body, auth: false }),
    login: (body: LoginRequest) =>
      request<LoginResponse>("POST", "/auth/login", { body, auth: false }),
    twoFactor: (body: TwoFactorRequest) =>
      request<LoginSuccess>("POST", "/auth/2fa", { body, auth: false }),

    // session and account
    logout: () => request<void>("POST", "/auth/logout"),
    /** Revokes a specific session token (e.g. one from a superseded sign-in) without storing it. */
    logoutToken: (token: string) => request<void>("POST", "/auth/logout", { token }),
    reauth: (authKey: string) =>
      request<ReauthResponse>("POST", "/account/reauth", { body: { authKey } }),
    reauthTwoFactor: (body: TwoFactorRequest) =>
      request<{ status: "ok" }>("POST", "/account/reauth/2fa", { body }),
    account: () => request<AccountResponse>("GET", "/account"),
    getSettings: () => request<UserSettings>("GET", "/account/settings"),
    updateSettings: (settings: UserSettings) =>
      request<UserSettings>("PUT", "/account/settings", { body: settings }),
    changePassword: (body: ChangePasswordRequest) =>
      request<void>("PUT", "/account/password", { body }),
    deleteAccount: () => request<void>("DELETE", "/account"),
    sessions: () => request<SessionInfo[]>("GET", "/account/sessions"),
    revokeSession: (sessionId: string) =>
      request<void>("DELETE", `/account/sessions/${id(sessionId)}`),
    events: (limit = 100) => request<SecurityEventInfo[]>("GET", `/account/events?limit=${limit}`),
    exportAuth: () => request<void>("POST", "/account/export-auth"),

    // second factors
    totpSetup: () => request<TotpSetupResponse>("POST", "/2fa/totp/setup"),
    totpConfirm: (code: string) =>
      request<TwoFactorEnabledResponse>("POST", "/2fa/totp/confirm", { body: { code } }),
    totpDisable: () => request<void>("DELETE", "/2fa/totp"),
    webauthnOptions: () => request<unknown>("POST", "/2fa/webauthn/options"),
    webauthnVerify: (name: string, attestation: Record<string, unknown>) =>
      request<TwoFactorEnabledResponse>("POST", "/2fa/webauthn/verify", {
        body: { name, attestation },
      }),
    webauthnDelete: (credentialId: string) =>
      request<void>("DELETE", `/2fa/webauthn/${id(credentialId)}`),
    regenerateRecoveryCodes: () =>
      request<RecoveryCodesResponse>("POST", "/2fa/recovery/regenerate"),

    // vault
    sync: (since?: number) =>
      request<SyncResponse>("GET", since === undefined ? "/sync" : `/sync?since=${since}`),
    createItem: (body: CreateItemRequest) => request<ItemRecord>("POST", "/items", { body }),
    batchCreateItems: (items: CreateItemRequest[], opts: { import?: boolean } = {}) =>
      request<BatchCreateItemsResponse>(
        "POST",
        opts.import ? "/items/batch?import=true" : "/items/batch",
        { body: { items } },
      ),
    updateItem: (itemId: string, revision: number, body: UpdateItemRequest) =>
      request<ItemRecord>("PUT", `/items/${id(itemId)}`, {
        body,
        headers: { "if-match": String(revision) },
      }),
    trashItem: (itemId: string) => request<ItemRecord>("DELETE", `/items/${id(itemId)}`),
    restoreItem: (itemId: string) => request<ItemRecord>("POST", `/items/${id(itemId)}/restore`),
    purgeItem: (itemId: string) => request<void>("DELETE", `/items/${id(itemId)}?permanent=true`),
    createFolder: (body: { id: string; encryptedName: string }) =>
      request<FolderRecord>("POST", "/folders", { body }),
    updateFolder: (folderId: string, revision: number, encryptedName: string) =>
      request<FolderRecord>("PUT", `/folders/${id(folderId)}`, {
        body: { encryptedName },
        headers: { "if-match": String(revision) },
      }),
    deleteFolder: (folderId: string) => request<void>("DELETE", `/folders/${id(folderId)}`),

    // admin
    listInvites: () => request<InviteInfo[]>("GET", "/admin/invites"),
    createInvite: (body: { email?: string; role?: Role; expiresInHours?: number }) =>
      request<CreatedInvite>("POST", "/admin/invites", { body }),
    deleteInvite: (inviteId: string) => request<void>("DELETE", `/admin/invites/${id(inviteId)}`),
    listUsers: () => request<AdminUser[]>("GET", "/admin/users"),
    disableUser: (userId: string) => request<void>("POST", `/admin/users/${id(userId)}/disable`),
    enableUser: (userId: string) => request<void>("POST", `/admin/users/${id(userId)}/enable`),
    deleteUser: (userId: string) => request<void>("DELETE", `/admin/users/${id(userId)}`),
    getInstanceSettings: () => request<InstanceSettings>("GET", "/admin/settings"),
    updateInstanceSettings: (settings: InstanceSettings) =>
      request<InstanceSettings>("PUT", "/admin/settings", { body: settings }),
  };
}
