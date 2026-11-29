import {
  AuthService,
  createApiClient,
  type VaultItem,
  VaultLockedError,
  type VaultSnapshot,
  VaultStore,
} from "@pm/client";
import { type AccountKeys, fromBase64, toBase64, wipe } from "@pm/crypto";
import { type ItemPayload, matchItems, parseTotpSecret, totpNow } from "@pm/vault";
import { z } from "zod";
import type { ErrorCode, Failure, Request } from "../shared/messages";
import { toErrorCode } from "./errors";
import type { ExtensionStorage, StoredKeys } from "./storage";

export type ListItem = {
  id: string;
  type: "login" | "note";
  name: string;
  username: string | null;
  favorite: boolean;
  uris: string[];
  hasPassword: boolean;
  hasTotp: boolean;
};
export type ItemDetail = ListItem & { notes: string | null };
export type PopupState =
  | { view: "setup" }
  | { view: "signed-out"; serverUrl: string }
  | { view: "two-factor"; methods: SecondFactor[]; webauthnOnly: boolean }
  | { view: "locked"; email: string | null }
  | {
      view: "unlocked";
      email: string;
      online: boolean;
      serverUrl: string;
      items: ListItem[];
      matches: { thisSite: string[]; sameDomain: string[]; domain: string | null };
      fillable: boolean;
      tabId: number | null;
      /** A background sync is still running: the list may be about to change. */
      syncing: boolean;
    };
export type FillOutcome =
  | { ok: true; filled: ("username" | "password")[]; totpCopied: boolean }
  | { ok: false; error: ErrorCode };
export type ControllerPorts = {
  fetch: typeof fetch;
  now: () => number;
  activeTab(tabId?: number): Promise<{ id: number; url: string } | null>;
  /** Task 5 wires the offscreen clipboard. */
  copy(text: string): Promise<void>;
  /** The offscreen clipboard has cleared itself; close its document. */
  clipboardDone(seq: number): Promise<void>;
  fill(itemId: string, tabId: number): Promise<FillOutcome>;
  /** schedule.ts */
  onUnlockedChange(unlocked: boolean, lockTimeoutMinutes: number | null): void;
};
export type Credentials = {
  username: string | null;
  password: string | null;
  totp: string | null;
  uris: LoginFields["uris"];
};

type SecondFactor = "totp" | "recovery";
type LoginFields = Extract<ItemPayload, { type: "login" }>["login"];
type LiveItem = Extract<VaultItem, { status: "ok" }>;
type PendingSignIn = { challengeToken: string; methods: SecondFactor[]; webauthnOnly: boolean };

const DEVICE = { name: "Chrome", type: "extension" } as const;
const HEALTH_TIMEOUT_MS = 10_000;
const API_TIMEOUT_MS = 8000;
/** The popup re-asks for its state while a sync runs; those asks must not start another one. */
const SYNC_COOLDOWN_MS = 3000;
const Health = z.object({ status: z.literal("ok") });
const OK = { ok: true } as const;
const failure = (error: ErrorCode): Failure => ({ ok: false, error });

/**
 * The service worker's session: one VaultStore per server URL, its keys parked in session storage
 * so a worker restart resumes without the password. Answers are `{ ok: true, ... }` or Failure.
 * Replies that carry plaintext (reveal, totpCode) go only to the extension's own pages (router).
 */
export class ExtensionController {
  readonly #storage: ExtensionStorage;
  readonly #ports: ControllerPorts;
  #store: VaultStore | null = null;
  #unsubscribe: (() => void) | null = null;
  #lastState: VaultSnapshot["state"] | null = null;
  #lastMinutes: number | null = null;
  #pending: PendingSignIn | null = null;
  #syncing: Promise<void> | null = null;
  #syncedAt = Number.NEGATIVE_INFINITY;
  /** Storage and schedule side effects of store transitions, in transition order. */
  #effects: Promise<void> = Promise.resolve();

  private constructor(storage: ExtensionStorage, ports: ControllerPorts) {
    this.#storage = storage;
    this.#ports = ports;
  }

  /** Builds the store for the saved server and resumes from parked keys if possible. */
  static async create(
    storage: ExtensionStorage,
    ports: ControllerPorts,
  ): Promise<ExtensionController> {
    const controller = new ExtensionController(storage, ports);
    await controller.#open();
    await controller.#effects;
    if (controller.#store?.getSnapshot().state !== "unlocked") {
      // a sync alarm from a previous browser session, or keys left without a usable server
      ports.onUnlockedChange(false, null);
      await storage.clearKeys().catch(() => {});
    }
    return controller;
  }

  get store(): VaultStore | null {
    return this.#store;
  }

  async handle(request: Request): Promise<unknown> {
    try {
      return await this.#dispatch(request);
    } catch (error) {
      return failure(toErrorCode(error));
    } finally {
      await this.#effects;
    }
  }

  /** Idle or screen lock: only an open vault is locked; a pending sign-in is left alone. */
  async lock(): Promise<void> {
    const store = this.#store;
    if (store?.getSnapshot().state === "unlocked") store.lock("timeout");
    await this.#effects;
  }

  /** The periodic alarm; failures only flip `online` or sign out inside the store. */
  async sync(): Promise<void> {
    const store = this.#store;
    if (store?.getSnapshot().state === "unlocked") await store.sync().catch(() => {});
    await this.#effects;
  }

  /** For fill.ts: the decrypted login fields of one item, or null. Plaintext: never log it. */
  credentials(id: string): Credentials | null {
    const item = this.#liveItems().find((i) => i.id === id);
    if (item?.payload.type !== "login") return null;
    const { username, password, totp, uris } = item.payload.login;
    return {
      username: username || null,
      password: password || null,
      totp: totp || null,
      uris: uris.map(({ uri, match }) => ({ uri, match })),
    };
  }

  items(): { id: string; payload: ItemPayload }[] {
    return this.#liveItems().map(({ id, payload }) => ({ id, payload }));
  }

  // --- requests -----------------------------------------------------------------------------

  async #dispatch(request: Request): Promise<unknown> {
    switch (request.type) {
      case "ping":
        return OK; // keeps the worker (and its pending sign-in) alive; no side effects
      case "getState":
        return { ok: true, state: await this.#state(request.tabId) };
      case "signIn":
        return this.#signIn(request.email, request.password);
      case "twoFactor":
        return this.#twoFactor(request.method, request.code);
      case "cancelSignIn":
        this.#store?.cancelSignIn();
        this.#pending = null;
        return OK;
      case "unlock": {
        const store = this.#store;
        if (!store) return failure("invalid_server");
        await store.unlock(request.password);
        return OK;
      }
      case "lock":
        this.#store?.lock("manual");
        return OK;
      case "signOut":
        this.#pending = null;
        await this.#store?.signOut();
        return OK;
      case "getItem": {
        const item = this.#requireItem(request.id);
        if (!item) return failure("not_found");
        return { ok: true, item: { ...listItem(item), notes: item.payload.notes ?? null } };
      }
      case "reveal": {
        const password = this.#field(request.id, "password");
        return password ? { ok: true, password } : failure("not_found");
      }
      case "totpCode": {
        const secret = this.#field(request.id, "totp");
        if (!secret) return failure("not_found");
        const { code, secondsRemaining } = await totpNow(
          parseTotpSecret(secret),
          this.#ports.now(),
        );
        return { ok: true, code, secondsRemaining };
      }
      case "copyField": {
        const value = this.#field(request.id, request.field);
        if (!value) return failure("not_found");
        const text =
          request.field === "totp"
            ? (await totpNow(parseTotpSecret(value), this.#ports.now())).code
            : value;
        await this.#ports.copy(text);
        return OK;
      }
      case "copyText":
        await this.#ports.copy(request.text);
        return OK;
      case "fill":
        return this.#ports.fill(request.id, request.tabId);
      case "getSettings":
        return { ok: true, serverUrl: this.#storage.serverUrl(), ...this.#account() };
      case "setServer":
        return this.#setServer(request.url);
      case "offscreenDone":
        await this.#ports.clipboardDone(request.seq);
        return OK;
    }
  }

  async #state(tabId: number | undefined): Promise<PopupState> {
    const store = this.#store;
    const serverUrl = this.#storage.serverUrl();
    if (!store || serverUrl === null) return { view: "setup" };
    const pending = this.#pending;
    if (pending) {
      if (store.isSignInPending()) {
        return { view: "two-factor", methods: pending.methods, webauthnOnly: pending.webauthnOnly };
      }
      this.#pending = null; // expired or abandoned inside the store
    }
    // opening the popup is a sync point, but the popup gets the cached snapshot at once;
    // failures only flip `online` or sign the store out, and the popup asks again while syncing
    if (store.getSnapshot().state === "unlocked") this.#syncInBackground(store);
    const snapshot = store.getSnapshot();
    if (snapshot.state === "signed-out") return { view: "signed-out", serverUrl };
    if (snapshot.state === "locked") return { view: "locked", email: this.#account().email };

    const live = this.#liveItems();
    const items = live.map(listItem).sort((a, b) => a.name.localeCompare(b.name, "ru"));
    const tab = await this.#ports.activeTab(tabId).catch(() => null);
    const found = tab ? matchItems(tab.url, live) : null;
    return {
      view: "unlocked",
      email: snapshot.email,
      online: snapshot.online,
      serverUrl,
      items,
      matches: {
        thisSite: found?.thisSite.map((m) => m.id) ?? [],
        sameDomain: found?.sameDomain.map((m) => m.id) ?? [],
        domain: found?.domain ?? null,
      },
      fillable: tab !== null && isWebUrl(tab.url),
      tabId: tab?.id ?? null,
      syncing: this.#syncing !== null,
    };
  }

  #syncInBackground(store: VaultStore): void {
    if (this.#syncing || this.#ports.now() - this.#syncedAt < SYNC_COOLDOWN_MS) return;
    const run: Promise<void> = store
      .sync()
      .catch(() => {})
      .finally(() => {
        this.#syncedAt = this.#ports.now();
        if (this.#syncing === run) this.#syncing = null;
      });
    this.#syncing = run;
  }

  async #signIn(email: string, password: string): Promise<unknown> {
    const store = this.#store;
    if (!store) return failure("invalid_server");
    this.#pending = null;
    const result = await store.signIn(email, password, DEVICE);
    if (result.status === "ok") return OK;
    const methods = result.methods.filter(
      (m): m is SecondFactor => m === "totp" || m === "recovery",
    );
    const webauthnOnly = !methods.includes("totp") && !methods.includes("recovery");
    this.#pending = { challengeToken: result.challengeToken, methods, webauthnOnly };
    return { ok: true, twoFactor: { methods, webauthnOnly } };
  }

  /** A wrong code keeps the pending sign-in (the store does too), so the user can retry. */
  async #twoFactor(method: SecondFactor, code: string): Promise<unknown> {
    const store = this.#store;
    const pending = this.#pending;
    if (!store || !pending || !store.isSignInPending()) {
      this.#pending = null;
      return failure("session_expired");
    }
    try {
      await store.completeTwoFactor(pending.challengeToken, { method, code });
    } finally {
      if (this.#pending === pending && !store.isSignInPending()) this.#pending = null;
    }
    return OK;
  }

  async #setServer(input: string): Promise<unknown> {
    const url = input.trim().replace(/\/+$/, "");
    if (!isAllowedServer(url)) return failure("invalid_server");
    if (!(await this.#healthy(url))) return failure("server_unreachable");
    const store = this.#store;
    if (store) {
      store.cancelSignIn();
      if (store.getSnapshot().state !== "signed-out") await store.signOut();
    }
    await this.#storage.clearAccount();
    await this.#storage.clearKeys();
    await this.#storage.setServerUrl(url);
    await this.#open();
    return OK;
  }

  async #healthy(url: string): Promise<boolean> {
    try {
      const response = await this.#ports.fetch(`${url}/api/v1/health`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      if (!response.ok) return false;
      return Health.safeParse(await response.json()).success;
    } catch {
      return false;
    }
  }

  // --- store lifecycle ----------------------------------------------------------------------

  async #open(): Promise<void> {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#store = null;
    this.#pending = null;
    this.#syncing = null;
    this.#syncedAt = Number.NEGATIVE_INFINITY;
    this.#lastState = null;
    this.#lastMinutes = null;
    const serverUrl = this.#storage.serverUrl();
    if (serverUrl === null) return;
    const tokens = this.#storage.tokens;
    const api = createApiClient({
      baseUrl: `${serverUrl}/api/v1`,
      tokenStore: tokens,
      fetch: this.#ports.fetch,
      timeoutMs: API_TIMEOUT_MS,
    });
    const auth = new AuthService(api, tokens);
    const store = new VaultStore({
      api,
      auth,
      tokens,
      cache: this.#storage.cache,
      autoLock: false,
      syncIntervalMs: 0,
    });
    this.#store = store;
    this.#lastState = store.getSnapshot().state;
    // installed before resume(), so the resumed unlock is mirrored like any other
    this.#unsubscribe = store.subscribe(() => this.#mirror(store));
    const stored = await this.#storage.loadKeys();
    if (!stored) return;
    if (store.getSnapshot().state === "locked" && (await resume(store, stored))) return;
    await this.#storage.clearKeys();
  }

  /** Mirrors store transitions into session storage and the idle/alarm schedule. */
  #mirror(store: VaultStore): void {
    if (store !== this.#store) return;
    const snapshot = store.getSnapshot();
    const previous = this.#lastState;
    this.#lastState = snapshot.state;
    if (snapshot.state === "unlocked") {
      const minutes = snapshot.settings.lockTimeoutMinutes;
      const entered = previous !== "unlocked";
      if (!entered && minutes === this.#lastMinutes) return;
      this.#lastMinutes = minutes;
      const keys = entered ? store.resumable() : null;
      const parked = keys ? encodeKeys(keys) : null;
      this.#effect(async () => {
        if (parked) await this.#storage.saveKeys(parked).catch(() => {});
        this.#ports.onUnlockedChange(true, minutes);
      });
      return;
    }
    if (previous === snapshot.state) return;
    this.#lastMinutes = null;
    this.#effect(async () => {
      await this.#storage.clearKeys().catch(() => {});
      // skipped if a new sign-in (or another store) took over before this ran
      if (store === this.#store && store.getSnapshot().state === "signed-out") {
        await this.#storage.clearAccount().catch(() => {});
      }
      this.#ports.onUnlockedChange(false, null);
    });
  }

  #effect(run: () => Promise<void>): void {
    this.#effects = this.#effects.then(run).catch(() => {});
  }

  // --- reading the vault --------------------------------------------------------------------

  #liveItems(): LiveItem[] {
    const snapshot = this.#store?.getSnapshot();
    if (snapshot?.state !== "unlocked") return [];
    return snapshot.items.filter(
      (item): item is LiveItem => item.status === "ok" && item.deletedAt === null,
    );
  }

  /** The live item or null if unknown; throws VaultLockedError (answered as `locked`) unless unlocked. */
  #requireItem(id: string): LiveItem | null {
    if (this.#store?.getSnapshot().state !== "unlocked") throw new VaultLockedError();
    return this.#liveItems().find((item) => item.id === id) ?? null;
  }

  #field(id: string, field: "username" | "password" | "totp"): string | null {
    const item = this.#requireItem(id);
    if (item?.payload.type !== "login") return null;
    return item.payload.login[field] || null;
  }

  #account(): { email: string | null; lockTimeoutMinutes: number | null } {
    const snapshot = this.#store?.getSnapshot();
    if (snapshot?.state === "unlocked") {
      return { email: snapshot.email, lockTimeoutMinutes: snapshot.settings.lockTimeoutMinutes };
    }
    const cached = this.#store ? this.#storage.cache.load() : null;
    return {
      email: cached?.email ?? null,
      lockTimeoutMinutes: cached?.account.settings?.lockTimeoutMinutes ?? null,
    };
  }
}

function listItem(item: LiveItem): ListItem {
  const { payload } = item;
  const login = payload.type === "login" ? payload.login : null;
  return {
    id: item.id,
    type: payload.type,
    name: payload.name,
    username: login?.username || null,
    favorite: payload.favorite,
    uris: login?.uris.map((u) => u.uri) ?? [],
    hasPassword: Boolean(login?.password),
    hasTotp: Boolean(login?.totp),
  };
}

function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** https anywhere; plain http only to this machine. No credentials, query or fragment. */
function isAllowedServer(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  if (parsed.protocol === "https:") return true;
  return (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  );
}

function wipeKeys(keys: AccountKeys): void {
  wipe(keys.userKey);
  wipe(keys.publicKey);
  wipe(keys.privateKey);
}

/** Takes ownership of `keys` (copies from resumable()) and wipes them. */
function encodeKeys(keys: AccountKeys): StoredKeys {
  try {
    return {
      userKey: toBase64(keys.userKey),
      publicKey: toBase64(keys.publicKey),
      privateKey: toBase64(keys.privateKey),
    };
  } finally {
    wipeKeys(keys);
  }
}

/** resume() copies the keys, so the decoded buffers are wiped either way. */
async function resume(store: VaultStore, stored: StoredKeys): Promise<boolean> {
  let keys: AccountKeys | null = null;
  try {
    keys = {
      userKey: fromBase64(stored.userKey),
      publicKey: fromBase64(stored.publicKey),
      privateKey: fromBase64(stored.privateKey),
    };
    await store.resume(keys);
    return true;
  } catch {
    return false;
  } finally {
    if (keys) wipeKeys(keys);
  }
}
