import type {
  ItemRecord,
  Role,
  SyncAccount,
  SyncResponse,
  TwoFactorMethod,
  UserSettings,
} from "@pm/api";
import { type AccountKeys, CryptoError, deriveLoginKeys, unlockAccount, wipe } from "@pm/crypto";
import { type ItemPayload, sealItem, uuidv7 } from "@pm/vault";
import type { ApiClient } from "./api-client";
import type { AuthService, Device, TwoFactorSubmission } from "./auth-service";
import { type Clock, systemClock } from "./clock";
import { ApiError, NetworkError, VaultLockedError, WrongPasswordError } from "./errors";
import type { TokenStore } from "./token-store";
import { decryptFolder, decryptItem, type VaultFolder, type VaultItem } from "./vault-records";

export type LockReason = "timeout" | "manual" | "password-changed";

export type VaultSnapshot =
  | { state: "signed-out" }
  | { state: "locked"; reason?: LockReason }
  | {
      state: "unlocked";
      userId: string;
      email: string;
      role: Role;
      settings: UserSettings;
      revision: number;
      items: VaultItem[];
      folders: VaultFolder[];
      online: boolean;
    };

export type SignInResult =
  | { status: "ok" }
  | {
      status: "two_factor_required";
      challengeToken: string;
      methods: TwoFactorMethod[];
      webauthnOptions?: unknown;
    };

export type VaultStoreOptions = {
  api: ApiClient;
  auth: AuthService;
  tokens: TokenStore;
  clock?: Clock;
  syncIntervalMs?: number;
};

/** Everything that exists only while unlocked. Mutated in place, published as snapshots. */
type Session = {
  userId: string;
  email: string;
  role: Role;
  settings: UserSettings;
  keys: AccountKeys;
  protectedUserKey: string;
  revision: number;
  items: Map<string, VaultItem>;
  folders: Map<string, VaultFolder>;
  online: boolean;
};

export class VaultStore {
  readonly api: ApiClient;
  readonly auth: AuthService;
  protected readonly tokens: TokenStore;
  protected readonly clock: Clock;
  private readonly syncIntervalMs: number;
  private snapshot: VaultSnapshot;
  private readonly listeners = new Set<() => void>();
  protected session: Session | null = null;
  private pendingEncKey: Uint8Array | null = null;
  private lockTimer: unknown = null;
  private syncTimer: unknown = null;
  private syncing: Promise<void> | null = null;

  constructor(options: VaultStoreOptions) {
    this.api = options.api;
    this.auth = options.auth;
    this.tokens = options.tokens;
    this.clock = options.clock ?? systemClock;
    this.syncIntervalMs = options.syncIntervalMs ?? 5 * 60_000;
    this.snapshot = options.tokens.get() ? { state: "locked" } : { state: "signed-out" };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VaultSnapshot => this.snapshot;

  // --- signing in and unlocking -------------------------------------------------------------

  async signIn(email: string, password: string, device: Device): Promise<SignInResult> {
    this.discardPending();
    const result = await this.auth.login(email, password, device);
    if (result.status === "ok") {
      await this.open(() => result.encKey);
      return { status: "ok" };
    }
    this.pendingEncKey = result.encKey;
    return {
      status: "two_factor_required",
      challengeToken: result.challengeToken,
      methods: result.methods,
      ...(result.webauthnOptions === undefined ? {} : { webauthnOptions: result.webauthnOptions }),
    };
  }

  /** A wrong code keeps the pending sign-in, so the user can retry. */
  async completeTwoFactor(challengeToken: string, submission: TwoFactorSubmission): Promise<void> {
    const encKey = this.pendingEncKey;
    if (!encKey) throw new Error("no sign-in is in progress");
    await this.auth.completeTwoFactor(challengeToken, submission);
    this.pendingEncKey = null;
    await this.open(() => encKey);
  }

  cancelSignIn(): void {
    this.discardPending();
  }

  async unlock(password: string): Promise<void> {
    if (this.snapshot.state !== "locked") throw new Error("the vault is not locked");
    await this.open(
      (account) => deriveLoginKeys(password, account.kdfSalt, account.kdfParams).encKey,
    );
  }

  lock(reason: LockReason = "manual"): void {
    this.discardPending();
    if (!this.session) return;
    this.closeSession();
    this.setSnapshot({ state: "locked", reason });
  }

  async signOut(): Promise<void> {
    this.discardPending();
    this.closeSession();
    await this.auth.logout();
    this.setSnapshot({ state: "signed-out" });
  }

  // --- synchronisation ----------------------------------------------------------------------

  /** Concurrent calls share one request. Network failures only flip `online`. */
  sync(): Promise<void> {
    const session = this.session;
    if (!session) return Promise.resolve();
    if (this.syncing) return this.syncing;
    this.syncing = this.runSync(session).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  touch(): void {
    if (this.session) this.armLockTimer();
  }

  onFocus(): void {
    if (this.session) void this.sync().catch(() => {});
  }

  // --- changes ------------------------------------------------------------------------------

  async createItem(payload: ItemPayload, folderId: string | null = null): Promise<VaultItem> {
    const session = this.requireSession();
    const id = uuidv7(this.clock.now());
    const sealed = sealItem(session.keys.userKey, session.userId, id, payload);
    const record = await this.call(() => this.api.createItem({ ...sealed, folderId }));
    return this.applyItem(session, record);
  }

  // --- internals ----------------------------------------------------------------------------

  protected requireSession(): Session {
    if (!this.session) throw new VaultLockedError();
    return this.session;
  }

  /** Runs an API call; an expired session signs the store out before the error propagates. */
  protected async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      this.handleAuthFailure(error);
      throw error;
    }
  }

  protected applyItem(session: Session, record: ItemRecord): VaultItem {
    const item = decryptItem(session.keys, session.userId, record);
    if (this.session === session) {
      session.items.set(item.id, item);
      this.publish();
    }
    return item;
  }

  protected publish(): void {
    const s = this.session;
    if (!s) return;
    this.setSnapshot({
      state: "unlocked",
      userId: s.userId,
      email: s.email,
      role: s.role,
      settings: s.settings,
      revision: s.revision,
      items: [...s.items.values()],
      folders: [...s.folders.values()],
      online: s.online,
    });
  }

  protected armLockTimer(): void {
    if (this.lockTimer !== null) this.clock.clearTimeout(this.lockTimer);
    this.lockTimer = null;
    const session = this.session;
    if (!session) return;
    this.lockTimer = this.clock.setTimeout(
      () => this.lock("timeout"),
      session.settings.lockTimeoutMinutes * 60_000,
    );
  }

  protected handleAuthFailure(error: unknown): void {
    if (error instanceof ApiError && error.code === "session_expired") {
      this.discardPending();
      this.closeSession();
      this.setSnapshot({ state: "signed-out" });
    }
  }

  private async open(deriveEncKey: (account: SyncAccount) => Uint8Array): Promise<void> {
    let account: Awaited<ReturnType<ApiClient["account"]>>;
    let sync: SyncResponse;
    try {
      [account, sync] = await Promise.all([this.api.account(), this.api.sync()]);
    } catch (error) {
      this.handleAuthFailure(error);
      if (this.snapshot.state === "signed-out" && this.tokens.get()) {
        this.setSnapshot({ state: "locked" });
      }
      throw error;
    }
    const encKey = deriveEncKey(sync.account);
    let keys: AccountKeys;
    try {
      keys = unlockAccount(encKey, sync.account);
    } catch (error) {
      if (this.snapshot.state === "signed-out" && this.tokens.get()) {
        this.setSnapshot({ state: "locked" });
      }
      if (error instanceof CryptoError) throw new WrongPasswordError();
      throw error;
    } finally {
      wipe(encKey);
    }
    this.session = {
      userId: account.userId,
      email: account.email,
      role: account.role,
      settings: sync.account.settings,
      keys,
      protectedUserKey: sync.account.protectedUserKey,
      revision: sync.revision,
      items: new Map(sync.items.map((r) => [r.id, decryptItem(keys, account.userId, r)])),
      folders: new Map(sync.folders.map((r) => [r.id, decryptFolder(keys, account.userId, r)])),
      online: true,
    };
    this.armLockTimer();
    this.syncTimer = this.clock.setInterval(() => {
      void this.sync().catch(() => {});
    }, this.syncIntervalMs);
    this.publish();
  }

  private async runSync(session: Session): Promise<void> {
    let response: SyncResponse;
    try {
      response = await this.api.sync(session.revision);
    } catch (error) {
      if (error instanceof NetworkError) {
        if (this.session === session && session.online) {
          session.online = false;
          this.publish();
        }
        return;
      }
      this.handleAuthFailure(error);
      throw error;
    }
    if (this.session !== session) return;
    if (response.account.protectedUserKey !== session.protectedUserKey) {
      this.lock("password-changed");
      return;
    }
    if (response.full) {
      session.items = new Map();
      session.folders = new Map();
    }
    for (const r of response.items) {
      session.items.set(r.id, decryptItem(session.keys, session.userId, r));
    }
    for (const r of response.folders) {
      session.folders.set(r.id, decryptFolder(session.keys, session.userId, r));
    }
    const timeoutChanged =
      response.account.settings.lockTimeoutMinutes !== session.settings.lockTimeoutMinutes;
    session.settings = response.account.settings;
    session.revision = response.revision;
    session.online = true;
    if (timeoutChanged) this.armLockTimer();
    this.publish();
  }

  private closeSession(): void {
    const session = this.session;
    if (!session) return;
    wipe(session.keys.userKey);
    wipe(session.keys.privateKey);
    this.session = null;
    if (this.lockTimer !== null) this.clock.clearTimeout(this.lockTimer);
    if (this.syncTimer !== null) this.clock.clearInterval(this.syncTimer);
    this.lockTimer = null;
    this.syncTimer = null;
  }

  private discardPending(): void {
    if (this.pendingEncKey) wipe(this.pendingEncKey);
    this.pendingEncKey = null;
  }

  private setSnapshot(next: VaultSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
