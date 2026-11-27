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
  private syncingSession: Session | null = null;
  private generation = 0;
  private openingGeneration: number | null = null;
  private lockDeadline = 0;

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
    this.generation += 1;
    const generation = this.generation;
    this.discardPending();
    const result = await this.auth.login(email, password, device);
    if (this.generation !== generation) {
      wipe(result.encKey);
      if (result.status === "ok") await this.auth.logout().catch(() => {});
      throw new VaultLockedError();
    }
    if (result.status === "ok") {
      await this.open(result.encKey);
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
    // Detached while the request is in flight, so cancelSignIn() cannot zero it underneath us.
    this.pendingEncKey = null;
    const generation = this.generation;
    try {
      await this.auth.completeTwoFactor(challengeToken, submission);
    } catch (error) {
      if (this.generation === generation && this.pendingEncKey === null)
        this.pendingEncKey = encKey;
      else wipe(encKey);
      throw error;
    }
    if (this.generation !== generation) {
      wipe(encKey);
      throw new VaultLockedError();
    }
    await this.open(encKey);
  }

  cancelSignIn(): void {
    this.discardPending();
  }

  async unlock(password: string): Promise<void> {
    if (this.snapshot.state !== "locked") throw new Error("the vault is not locked");
    if (this.openingGeneration !== null && this.openingGeneration === this.generation) {
      throw new Error("unlock already in progress");
    }
    await this.open(
      (account) => deriveLoginKeys(password, account.kdfSalt, account.kdfParams).encKey,
    );
  }

  lock(reason: LockReason = "manual"): void {
    this.generation += 1;
    this.discardPending();
    if (!this.session) return;
    this.closeSession();
    this.setSnapshot({ state: "locked", reason });
  }

  async signOut(): Promise<void> {
    this.generation += 1;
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
    if (this.syncing && this.syncingSession === session) return this.syncing;
    const run: Promise<void> = this.runSync(session).finally(() => {
      if (this.syncing === run) {
        this.syncing = null;
        this.syncingSession = null;
      }
    });
    this.syncing = run;
    this.syncingSession = session;
    return run;
  }

  touch(): void {
    if (!this.session) return;
    if (this.deadlinePassed()) this.lock("timeout");
    else this.armLockTimer();
  }

  onFocus(): void {
    if (!this.session) return;
    if (this.deadlinePassed()) this.lock("timeout");
    else void this.sync().catch(() => {});
  }

  /** A timer callback delayed by sleep must not extend the deadline. */
  private deadlinePassed(): boolean {
    return this.clock.now() >= this.lockDeadline;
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
    if (this.session !== session) throw new VaultLockedError();
    const item = decryptItem(session.keys, session.userId, record);
    session.items.set(item.id, item);
    this.publish();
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
    const ms = session.settings.lockTimeoutMinutes * 60_000;
    this.lockDeadline = this.clock.now() + ms;
    this.lockTimer = this.clock.setTimeout(() => this.lock("timeout"), ms);
  }

  protected handleAuthFailure(error: unknown): void {
    if (error instanceof ApiError && error.code === "session_expired") {
      this.discardPending();
      this.closeSession();
      this.setSnapshot({ state: "signed-out" });
    }
  }

  /** Takes ownership of `source` (a ready encKey or a deriver) and wipes every key it holds. */
  private async open(source: Uint8Array | ((account: SyncAccount) => Uint8Array)): Promise<void> {
    const generation = this.generation;
    this.openingGeneration = generation;
    let encKey: Uint8Array | null = typeof source === "function" ? null : source;
    let keys: AccountKeys | null = null;
    let adopted = false;
    const restoreLocked = () => {
      if (this.snapshot.state === "signed-out" && this.tokens.get()) {
        this.setSnapshot({ state: "locked" });
      }
    };
    try {
      let account: Awaited<ReturnType<ApiClient["account"]>>;
      let sync: SyncResponse;
      try {
        [account, sync] = await Promise.all([this.api.account(), this.api.sync()]);
      } catch (error) {
        if (this.generation !== generation) throw new VaultLockedError();
        this.handleAuthFailure(error);
        restoreLocked();
        throw error;
      }
      if (this.generation !== generation) throw new VaultLockedError();
      if (typeof source === "function") encKey = source(sync.account);
      if (!encKey) throw new Error("no key");
      try {
        keys = unlockAccount(encKey, sync.account);
      } catch (error) {
        restoreLocked();
        if (error instanceof CryptoError) throw new WrongPasswordError();
        throw error;
      }
      if (this.generation !== generation) throw new VaultLockedError();
      const opened = keys;
      this.closeSession();
      this.session = {
        userId: account.userId,
        email: account.email,
        role: account.role,
        settings: sync.account.settings,
        keys: opened,
        protectedUserKey: sync.account.protectedUserKey,
        revision: sync.revision,
        items: new Map(sync.items.map((r) => [r.id, decryptItem(opened, account.userId, r)])),
        folders: new Map(sync.folders.map((r) => [r.id, decryptFolder(opened, account.userId, r)])),
        online: true,
      };
      adopted = true;
      this.armLockTimer();
      this.syncTimer = this.clock.setInterval(() => {
        void this.sync().catch(() => {});
      }, this.syncIntervalMs);
      this.publish();
    } finally {
      if (encKey) wipe(encKey);
      if (keys && !adopted) {
        wipe(keys.userKey);
        wipe(keys.privateKey);
      }
      if (this.openingGeneration === generation) this.openingGeneration = null;
    }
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
    const items = response.full ? new Map<string, VaultItem>() : session.items;
    const folders = response.full ? new Map<string, VaultFolder>() : session.folders;
    for (const r of response.items) {
      const cached = session.items.get(r.id);
      if (cached && cached.revision >= r.revision) {
        if (response.full) items.set(r.id, cached);
        continue;
      }
      items.set(r.id, decryptItem(session.keys, session.userId, r));
    }
    for (const r of response.folders) {
      const cached = session.folders.get(r.id);
      if (cached && cached.revision >= r.revision) {
        if (response.full) folders.set(r.id, cached);
        continue;
      }
      folders.set(r.id, decryptFolder(session.keys, session.userId, r));
    }
    if (response.full) {
      // Local writes newer than the snapshot must survive it.
      for (const [id, cached] of session.items) {
        if (cached.revision > response.revision && !items.has(id)) items.set(id, cached);
      }
      for (const [id, cached] of session.folders) {
        if (cached.revision > response.revision && !folders.has(id)) folders.set(id, cached);
      }
      session.items = items;
      session.folders = folders;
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
    this.generation += 1;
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
