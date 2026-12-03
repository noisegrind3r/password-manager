import {
  type FolderRecord,
  type ItemRecord,
  MAX_BATCH_ITEMS,
  type ReauthResponse,
  type Role,
  type SyncAccount,
  type SyncResponse,
  type TwoFactorMethod,
  type UserSettings,
} from "@pm/api";
import {
  type AccountKeys,
  CryptoError,
  deriveLoginKeys,
  toBase64,
  unlockAccount,
  wipe,
} from "@pm/crypto";
import { type ExportSnapshot, type ItemPayload, sealFolderName, sealItem, uuidv7 } from "@pm/vault";
import type { ApiClient } from "./api-client";
import type { AuthService, Device, TwoFactorSubmission } from "./auth-service";
import { type Clock, systemClock } from "./clock";
import { conflictTokens } from "./conflict-token";
import {
  ApiError,
  ConflictError,
  isApiError,
  NetworkError,
  NotLockedError,
  UnlockInProgressError,
  VaultLockedError,
  WrongPasswordError,
} from "./errors";
import type { ImportPlan } from "./import-plan";
import { requestTokens } from "./request-token";
import { mergeSync, mirrorOf, type RecordMirror } from "./session-records";
import type { TokenStore } from "./token-store";
import type { CachedVault, VaultCache } from "./vault-cache";
import {
  decryptFolder,
  decryptItem,
  type VaultFolder,
  type VaultItem,
  withPasswordHistory,
} from "./vault-records";

export type LockReason = "timeout" | "manual" | "password-changed";

/** Published snapshots are frozen (the object, its arrays and its items). */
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
      items: readonly VaultItem[];
      folders: readonly VaultFolder[];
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
  /** 0 disables the periodic sync timer (the owner schedules syncs itself). */
  syncIntervalMs?: number;
  /** Encrypted record cache: enables offline unlock and resume(). Absent for the web client. */
  cache?: VaultCache;
  /** false: inactivity never locks (the owner locks on its own signals). Default true. */
  autoLock?: boolean;
};

/** The server's 2FA challenge lives this long; the pending encKey must not outlive it. */
const PENDING_SIGN_IN_TTL_MS = 5 * 60_000;

/** Everything that exists only while unlocked. Mutated in place, published as snapshots. */
type Session = {
  userId: string;
  email: string;
  role: Role;
  settings: UserSettings;
  /** The latest server account block (wrapped keys, KDF), kept for the cache. */
  account: SyncAccount;
  /** Ciphertext twin of items/folders; null when no cache is configured. */
  records: RecordMirror | null;
  keys: AccountKeys;
  protectedUserKey: string;
  revision: number;
  items: Map<string, VaultItem>;
  folders: Map<string, VaultFolder>;
  online: boolean;
  /** The bearer token this session was opened with; another value in the TokenStore means replaced. */
  readonly token: string;
  /** Opaque identity of this unlock; safe to hand out (ConflictError), unlike the session itself. */
  readonly conflictToken: object;
};

/**
 * Key-holding and other state lives in #private fields, so neither JSON.stringify(store) nor
 * Object.keys(store) can reach key material.
 */
export class VaultStore {
  readonly api: ApiClient;
  readonly auth: AuthService;
  readonly #tokens: TokenStore;
  readonly #clock: Clock;
  readonly #syncIntervalMs: number;
  readonly #cache: VaultCache | null;
  readonly #autoLock: boolean;
  readonly #listeners = new Set<() => void>();
  #snapshot: VaultSnapshot;
  #session: Session | null = null;
  #pendingEncKey: Uint8Array | null = null;
  #pendingTimer: unknown = null;
  #pendingDeadline = 0;
  /** Generation of a completeTwoFactor() in flight (its key is detached from #pendingEncKey). */
  #completingGeneration: number | null = null;
  #lockTimer: unknown = null;
  #syncTimer: unknown = null;
  #syncing: Promise<boolean> | null = null;
  #syncingSession: Session | null = null;
  #generation = 0;
  #openingGeneration: number | null = null;
  #lastActivity = 0;
  #changingPassword = 0;
  /** Bumped on every applied updateSettings(); a sync that overlapped one keeps the local settings. */
  #settingsWrites = 0;

  constructor(options: VaultStoreOptions) {
    this.api = options.api;
    this.auth = options.auth;
    this.#tokens = options.tokens;
    this.#clock = options.clock ?? systemClock;
    this.#syncIntervalMs = options.syncIntervalMs ?? 5 * 60_000;
    this.#cache = options.cache ?? null;
    this.#autoLock = options.autoLock ?? true;
    this.#snapshot = Object.freeze(
      options.tokens.get() ? { state: "locked" as const } : { state: "signed-out" as const },
    );
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSnapshot = (): VaultSnapshot => this.#snapshot;

  // --- signing in and unlocking -------------------------------------------------------------

  async signIn(email: string, password: string, device: Device): Promise<SignInResult> {
    this.#generation += 1;
    const generation = this.#generation;
    this.#discardPending();
    const result = await this.auth.login(email, password, device);
    if (this.#generation !== generation) {
      wipe(result.encKey);
      // never stored: revoke it so a superseded sign-in leaves no live session behind
      if (result.status === "ok") await this.auth.logout(result.sessionToken);
      throw new VaultLockedError();
    }
    if (result.status === "ok") {
      this.#replaceOpenSession();
      this.#cache?.clear(); // a new token: the cache must never outlive its account
      this.#adoptToken(result.sessionToken);
      await this.#open(result.encKey, result.sessionToken);
      return { status: "ok" };
    }
    this.#setPending(result.encKey, this.#clock.now() + PENDING_SIGN_IN_TTL_MS);
    return {
      status: "two_factor_required",
      challengeToken: result.challengeToken,
      methods: result.methods,
      ...(result.webauthnOptions === undefined ? {} : { webauthnOptions: result.webauthnOptions }),
    };
  }

  /** A wrong code keeps the pending sign-in (until it expires), so the user can retry. */
  async completeTwoFactor(challengeToken: string, submission: TwoFactorSubmission): Promise<void> {
    const deadline = this.#pendingDeadline;
    // Detached while the request is in flight, so cancelSignIn() cannot zero it underneath us.
    const encKey = this.#takePending();
    if (!encKey) throw new Error("no sign-in is in progress");
    if (this.#clock.now() >= deadline) {
      wipe(encKey);
      throw new Error("no sign-in is in progress");
    }
    const generation = this.#generation;
    this.#completingGeneration = generation;
    let token: string;
    try {
      try {
        token = await this.auth.completeTwoFactor(challengeToken, submission);
      } catch (error) {
        const current = this.#generation === generation && this.#pendingEncKey === null;
        if (current && this.#clock.now() < deadline) this.#setPending(encKey, deadline);
        else wipe(encKey);
        throw error;
      }
      if (this.#generation !== generation) {
        wipe(encKey);
        await this.auth.logout(token);
        throw new VaultLockedError();
      }
    } finally {
      if (this.#completingGeneration === generation) this.#completingGeneration = null;
    }
    this.#replaceOpenSession();
    this.#cache?.clear();
    this.#adoptToken(token);
    await this.#open(encKey, token);
  }

  /** Abandons a pending two-factor sign-in, including one whose completion is in flight. */
  cancelSignIn(): void {
    this.#generation += 1;
    this.#discardPending();
  }

  /** True while a two-factor sign-in waits for its code (or is being completed). */
  isSignInPending(): boolean {
    return this.#pendingEncKey !== null || this.#completingGeneration === this.#generation;
  }

  async unlock(password: string): Promise<void> {
    if (this.#snapshot.state !== "locked") throw new NotLockedError();
    if (this.#openingGeneration !== null && this.#openingGeneration === this.#generation) {
      throw new UnlockInProgressError();
    }
    await this.#open(
      (account) => deriveLoginKeys(password, account.kdfSalt, account.kdfParams).encKey,
      this.#tokens.get(),
    );
  }

  lock(reason: LockReason = "manual"): void {
    // A pending or completing two-factor sign-in has no session to lock; an idle or screen-lock
    // event must not throw it away (the user is typing the code). cancelSignIn() abandons it.
    const signingIn =
      this.#pendingEncKey !== null || this.#completingGeneration === this.#generation;
    if (!this.#session && signingIn) return;
    this.#generation += 1;
    this.#discardPending();
    if (!this.#session) return;
    this.#closeSession();
    this.#setSnapshot({ state: "locked", reason });
  }

  /** Copies of the live account keys (for the owner to park), or null unless unlocked. */
  resumable(): AccountKeys | null {
    const session = this.#session;
    if (!session) return null;
    const { userKey, publicKey, privateKey } = session.keys;
    return {
      userKey: new Uint8Array(userKey),
      publicKey: new Uint8Array(publicKey),
      privateKey: new Uint8Array(privateKey),
    };
  }

  /**
   * Locked -> unlocked from the encrypted cache and previously parked keys, without the password.
   * The keys must belong to the cached account. A sync follows in the background.
   */
  async resume(keys: AccountKeys): Promise<void> {
    if (this.#snapshot.state !== "locked") throw new NotLockedError();
    const cached = this.#cache?.load() ?? null;
    const token = this.#tokens.get();
    if (!cached || !token || cached.account.publicKey !== toBase64(keys.publicKey)) {
      throw new VaultLockedError();
    }
    const own: AccountKeys = {
      userKey: new Uint8Array(keys.userKey),
      publicKey: new Uint8Array(keys.publicKey),
      privateKey: new Uint8Array(keys.privateKey),
    };
    this.#generation += 1; // an unlock still in flight must not replace this session
    this.#discardPending();
    try {
      this.#adopt(
        cached,
        cached.account,
        cached.revision,
        cached.items,
        cached.folders,
        own,
        token,
        false,
      );
    } catch (error) {
      if (this.#session?.keys !== own) {
        wipe(own.userKey);
        wipe(own.privateKey);
      }
      throw error;
    }
    void this.#sync().catch(() => {});
  }

  /**
   * Signed-out at once; the server logout is best effort, for the token held at the start, and
   * clears the stored token only if it is still that one (a sign-in made meanwhile survives).
   */
  async signOut(): Promise<void> {
    const token = this.#tokens.get();
    this.#cache?.clear();
    this.#generation += 1;
    this.#closeSession();
    this.#discardPending();
    this.#setSnapshot({ state: "signed-out" });
    await this.auth.logout(token);
  }

  // --- synchronisation ----------------------------------------------------------------------

  /** Concurrent calls share one request. Network failures and 5xx answers only flip `online`. */
  sync(): Promise<void> {
    return this.#sync().then(() => {});
  }

  touch(): void {
    if (!this.#session) return;
    if (this.#deadlinePassed()) {
      this.lock("timeout");
      return;
    }
    this.#lastActivity = this.#clock.now();
    this.#armLockTimer();
  }

  onFocus(): void {
    if (!this.#session) return;
    if (this.#deadlinePassed()) this.lock("timeout");
    else void this.sync().catch(() => {});
  }

  // --- changes ------------------------------------------------------------------------------

  async createItem(payload: ItemPayload, folderId: string | null = null): Promise<VaultItem> {
    const session = this.#requireSession();
    const id = uuidv7(this.#clock.now());
    const sealed = sealItem(session.keys.userKey, session.userId, id, payload);
    const record = await this.#call(session, () => this.api.createItem({ ...sealed, folderId }));
    return this.#applyItem(session, record);
  }

  /**
   * `expectedRevision` is the revision the editor started from; the server answers 409 if the
   * record moved on since. Password history is still computed from the cached version.
   */
  async updateItem(
    id: string,
    payload: ItemPayload,
    folderId: string | null,
    expectedRevision?: number,
  ): Promise<VaultItem> {
    const session = this.#requireSession();
    const current = session.items.get(id);
    if (!current) throw new Error(`unknown item ${id}`);
    const next = withPasswordHistory(current, payload, new Date(this.#clock.now()).toISOString());
    return this.#putItem(session, id, expectedRevision ?? current.revision, next, folderId);
  }

  async trashItem(id: string): Promise<VaultItem> {
    const session = this.#requireSession();
    return this.#applyItem(session, await this.#call(session, () => this.api.trashItem(id)));
  }

  async restoreItem(id: string): Promise<VaultItem> {
    const session = this.#requireSession();
    return this.#applyItem(session, await this.#call(session, () => this.api.restoreItem(id)));
  }

  async purgeItem(id: string): Promise<void> {
    const session = this.#requireSession();
    await this.#call(session, () => this.api.purgeItem(id));
    if (this.#session === session) {
      session.items.delete(id);
      session.records?.items.delete(id);
      this.#saveCache(session);
      this.#publish();
    }
  }

  async createFolder(name: string): Promise<VaultFolder> {
    const session = this.#requireSession();
    const id = uuidv7(this.#clock.now());
    const encryptedName = sealFolderName(session.keys.userKey, session.userId, id, name);
    const record = await this.#call(session, () => this.api.createFolder({ id, encryptedName }));
    return this.#applyFolder(session, record);
  }

  async renameFolder(id: string, name: string): Promise<VaultFolder> {
    const session = this.#requireSession();
    const current = session.folders.get(id);
    if (!current) throw new Error(`unknown folder ${id}`);
    return this.#putFolder(session, id, current.revision, name);
  }

  /**
   * The server moves the folder's items out; a sync brings those changes in. If that sync fails,
   * the cache mirrors the delete locally so the UI stays consistent until the next sync.
   */
  async deleteFolder(id: string): Promise<void> {
    const session = this.#requireSession();
    await this.#call(session, () => this.api.deleteFolder(id));
    // A sync already in flight may predate the delete; let it finish, then ask again.
    await this.#syncing?.catch(() => {});
    let synced = false;
    try {
      synced = await this.#sync();
    } finally {
      if (!synced) this.#markFolderDeleted(session, id);
    }
  }

  /** Live items and folders, decrypted, for an export. Plaintext: never log or store it. */
  exportSnapshot(): ExportSnapshot {
    const session = this.#requireSession();
    const folders = [...session.folders.values()].flatMap((f) =>
      f.deletedAt === null && f.name !== null ? [{ id: f.id, name: f.name }] : [],
    );
    const items = [...session.items.values()].flatMap((item) =>
      item.deletedAt === null && item.status === "ok"
        ? [{ folderId: item.folderId, payload: item.payload }]
        : [],
    );
    return { folders, items };
  }

  /**
   * Creates the plan's folders, then all items in one batch. Safe to call again with the SAME
   * plan after any failure: ids the server already has count as done.
   */
  async importEntries(plan: ImportPlan): Promise<VaultItem[]> {
    const session = this.#requireSession();
    if (plan.items.length === 0) return [];
    if (plan.items.length > MAX_BATCH_ITEMS) {
      throw new RangeError(`at most ${MAX_BATCH_ITEMS} items can be imported at once`);
    }
    let needsSync = false;
    for (const folder of plan.folders) {
      const encryptedName = sealFolderName(
        session.keys.userKey,
        session.userId,
        folder.id,
        folder.name,
      );
      try {
        const record = await this.#call(session, () =>
          this.api.createFolder({ id: folder.id, encryptedName }),
        );
        this.#applyFolder(session, record);
      } catch (error) {
        if (!isApiError(error, "conflict")) throw error;
        needsSync = true; // created by an earlier attempt of this plan
      }
    }
    if (this.#session !== session) throw new VaultLockedError();
    const sealed = plan.items.map(({ id, folderId, payload }) => ({
      ...sealItem(session.keys.userKey, session.userId, id, payload),
      folderId,
    }));
    try {
      const { items } = await this.#call(session, () =>
        this.api.batchCreateItems(sealed, { import: true }),
      );
      if (this.#session !== session) throw new VaultLockedError();
      const decrypted = items.map((r) => decryptItem(session.keys, session.userId, r));
      for (const item of decrypted) session.items.set(item.id, item);
      for (const r of items) session.records?.items.set(r.id, r);
      this.#saveCache(session);
      if (needsSync) {
        // The batch is already committed: a failing refresh must not report the import as failed.
        try {
          await this.#sync();
        } catch {}
      }
      this.#publish();
      return decrypted;
    } catch (error) {
      if (!isApiError(error, "conflict")) throw error;
      // An earlier attempt of this plan may have been committed without us hearing back.
      await this.#sync();
      if (this.#session !== session) throw new VaultLockedError();
      const found = plan.items.map((i) => session.items.get(i.id));
      if (found.some((item) => item === undefined)) throw error;
      this.#publish();
      return found as VaultItem[];
    }
  }

  async resolveConflict(
    error: ConflictError,
    choice: "mine" | "theirs",
  ): Promise<VaultItem | VaultFolder> {
    const session = this.#requireSession();
    if (conflictTokens.get(error) !== session.conflictToken) throw new VaultLockedError();
    const c = error.conflict;
    if (c.kind === "item") {
      if (choice === "theirs") return this.#applyItem(session, c.theirsRecord);
      const nowIso = new Date(this.#clock.now()).toISOString();
      const payload = withPasswordHistory(c.theirs, c.mine.payload, nowIso);
      return this.#putItem(session, c.id, c.theirsRecord.revision, payload, c.mine.folderId);
    }
    if (choice === "theirs") return this.#applyFolder(session, c.theirsRecord);
    return this.#putFolder(session, c.id, c.theirsRecord.revision, c.mine.name);
  }

  async updateSettings(settings: UserSettings): Promise<void> {
    const session = this.#requireSession();
    await this.#call(session, () => this.api.updateSettings(settings));
    if (this.#session === session) {
      this.#settingsWrites += 1;
      session.settings = settings;
      this.#saveCache(session);
      this.#armLockTimer(); // from the last activity: may lock at once if the deadline passed
      this.#publish();
    }
  }

  reauth(password: string): Promise<ReauthResponse> {
    const session = this.#requireSession();
    return this.#call(session, () => this.auth.reauth(session.email, password));
  }

  reauthTwoFactor(challengeToken: string, submission: TwoFactorSubmission) {
    const session = this.#requireSession();
    return this.#call(session, () => this.auth.reauthTwoFactor(challengeToken, submission));
  }

  /** The new wrapped key is remembered so the next sync does not mistake it for an outside change. */
  async changePassword(newPassword: string): Promise<void> {
    const session = this.#requireSession();
    this.#changingPassword += 1;
    try {
      const protectedUserKey = await this.#call(session, () =>
        this.auth.changePassword(newPassword, session.keys.userKey),
      );
      if (this.#session === session) session.protectedUserKey = protectedUserKey;
    } finally {
      this.#changingPassword -= 1;
    }
    // refresh the cached account block (new wrapped key and salt)
    if (this.#session === session) void this.#sync().catch(() => {});
  }

  async deleteAccount(): Promise<void> {
    const session = this.#requireSession();
    await this.#call(session, () => this.api.deleteAccount());
    if (this.#tokens.get() === session.token) this.#tokens.set(null);
    this.#handleSignedOut();
  }

  // --- internals ----------------------------------------------------------------------------

  #requireSession(): Session {
    if (!this.#session) throw new VaultLockedError();
    return this.#session;
  }

  /**
   * Runs an API call for `session`. Nothing is sent if the session was replaced from outside;
   * an expired session signs the store out before the error propagates.
   */
  async #call<T>(session: Session, fn: () => Promise<T>): Promise<T> {
    if (this.#session !== session || this.#replacedFromOutside(session)) {
      throw new VaultLockedError();
    }
    try {
      return await fn();
    } catch (error) {
      this.#handleFailure(session, error);
      throw error;
    }
  }

  /**
   * Another tab signed in or out: the stored token is no longer this session's. With no token the
   * store signs out (locked needs a token); with a different one it locks, so the user can unlock
   * over that token (another user's token simply fails the unlock). Returns true when that happened.
   */
  #replacedFromOutside(session: Session): boolean {
    if (this.#session !== session) return false;
    const current = this.#tokens.get();
    if (current === session.token) return false;
    if (current === null) this.#handleSignedOut();
    else this.lock("manual");
    return true;
  }

  /** Only a session_expired for this session's own token ends it; a stale one is ignored. */
  #handleFailure(session: Session, error: unknown): void {
    if (this.#session !== session) return;
    if (this.#replacedFromOutside(session)) return;
    if (isApiError(error, "session_expired") && requestTokens.get(error) === session.token) {
      this.#handleSignedOut();
    }
  }

  #applyItem(session: Session, record: ItemRecord): VaultItem {
    if (this.#session !== session) throw new VaultLockedError();
    const cached = session.items.get(record.id);
    if (cached && cached.revision > record.revision) return cached;
    const item = decryptItem(session.keys, session.userId, record);
    session.items.set(item.id, item);
    session.records?.items.set(record.id, record);
    this.#saveCache(session);
    this.#publish();
    return item;
  }

  async #putItem(
    session: Session,
    id: string,
    revision: number,
    payload: ItemPayload,
    folderId: string | null,
  ): Promise<VaultItem> {
    const sealed = sealItem(session.keys.userKey, session.userId, id, payload);
    try {
      const record = await this.#call(session, () =>
        this.api.updateItem(id, revision, {
          type: sealed.type,
          folderId,
          encryptedItemKey: sealed.encryptedItemKey,
          encryptedData: sealed.encryptedData,
        }),
      );
      return this.#applyItem(session, record);
    } catch (error) {
      const current = conflictRecord<ItemRecord>(error);
      if (!current) throw error;
      if (this.#session !== session) throw new VaultLockedError();
      throw new ConflictError(
        {
          kind: "item",
          id,
          mine: { payload, folderId },
          theirs: decryptItem(session.keys, session.userId, current),
          theirsRecord: current,
        },
        session.conflictToken,
      );
    }
  }

  async #putFolder(
    session: Session,
    id: string,
    revision: number,
    name: string,
  ): Promise<VaultFolder> {
    const encryptedName = sealFolderName(session.keys.userKey, session.userId, id, name);
    try {
      const record = await this.#call(session, () =>
        this.api.updateFolder(id, revision, encryptedName),
      );
      return this.#applyFolder(session, record);
    } catch (error) {
      const current = conflictRecord<FolderRecord>(error);
      if (!current) throw error;
      if (this.#session !== session) throw new VaultLockedError();
      throw new ConflictError(
        {
          kind: "folder",
          id,
          mine: { name },
          theirs: decryptFolder(session.keys, session.userId, current),
          theirsRecord: current,
        },
        session.conflictToken,
      );
    }
  }

  #applyFolder(session: Session, record: FolderRecord): VaultFolder {
    if (this.#session !== session) throw new VaultLockedError();
    const cached = session.folders.get(record.id);
    if (cached && cached.revision > record.revision) return cached;
    const folder = decryptFolder(session.keys, session.userId, record);
    session.folders.set(folder.id, folder);
    session.records?.folders.set(record.id, record);
    this.#saveCache(session);
    this.#publish();
    return folder;
  }

  /** Local stand-in for the server's folder delete; revisions stay, so the next sync overrides it. */
  #markFolderDeleted(session: Session, id: string): void {
    if (this.#session !== session) return;
    const nowIso = new Date(this.#clock.now()).toISOString();
    const folder = session.folders.get(id);
    if (folder && folder.deletedAt === null) {
      session.folders.set(id, { ...folder, deletedAt: nowIso });
    }
    for (const [itemId, item] of session.items) {
      if (item.folderId === id) session.items.set(itemId, { ...item, folderId: null });
    }
    this.#publish();
  }

  #handleSignedOut(): void {
    this.#cache?.clear();
    this.#generation += 1;
    this.#discardPending();
    this.#closeSession();
    this.#setSnapshot({ state: "signed-out" });
  }

  #publish(): void {
    const s = this.#session;
    if (!s) return;
    const items = [...s.items.values()];
    const folders = [...s.folders.values()];
    for (const item of items) Object.freeze(item);
    for (const folder of folders) Object.freeze(folder);
    this.#setSnapshot({
      state: "unlocked",
      userId: s.userId,
      email: s.email,
      role: s.role,
      settings: Object.freeze({ ...s.settings }),
      revision: s.revision,
      items: Object.freeze(items),
      folders: Object.freeze(folders),
      online: s.online,
    });
  }

  #lockTimeoutMs(session: Session): number {
    return session.settings.lockTimeoutMinutes * 60_000;
  }

  /** Measured from the last activity, so a late timer or a settings change never extends it. */
  #deadlinePassed(): boolean {
    const session = this.#session;
    if (!session || !this.#autoLock) return false;
    return this.#clock.now() >= this.#lastActivity + this.#lockTimeoutMs(session);
  }

  #armLockTimer(): void {
    if (!this.#autoLock) return;
    if (this.#lockTimer !== null) this.#clock.clearTimeout(this.#lockTimer);
    this.#lockTimer = null;
    const session = this.#session;
    if (!session) return;
    const delay = this.#lastActivity + this.#lockTimeoutMs(session) - this.#clock.now();
    if (delay <= 0) {
      this.lock("timeout");
      return;
    }
    this.#lockTimer = this.#clock.setTimeout(() => this.lock("timeout"), delay);
  }

  /** Takes ownership of `source` (a ready encKey or a deriver) and wipes every key it holds. */
  async #open(
    source: Uint8Array | ((account: SyncAccount) => Uint8Array),
    token: string | null,
  ): Promise<void> {
    const generation = this.#generation;
    this.#openingGeneration = generation;
    let encKey: Uint8Array | null = typeof source === "function" ? null : source;
    let keys: AccountKeys | null = null;
    const restoreLocked = () => {
      if (this.#snapshot.state === "signed-out" && this.#tokens.get()) {
        this.#setSnapshot({ state: "locked" });
      }
    };
    try {
      let loaded: CachedVault & { online: boolean };
      try {
        const [account, sync] = await Promise.all([this.api.account(), this.api.sync()]);
        loaded = {
          userId: account.userId,
          email: account.email,
          role: account.role,
          account: sync.account,
          revision: sync.revision,
          items: sync.items,
          folders: sync.folders,
          online: true,
        };
      } catch (error) {
        if (this.#generation !== generation) throw new VaultLockedError();
        if (isApiError(error, "session_expired") && requestTokens.get(error) === token) {
          this.#handleSignedOut();
        }
        const unavailable =
          error instanceof NetworkError || (error instanceof ApiError && error.status >= 500);
        // only a password unlock may fall back to the cache; a fresh sign-in never does
        const cached = unavailable && typeof source === "function" ? this.#cache?.load() : null;
        if (!cached) {
          restoreLocked();
          throw error;
        }
        loaded = { ...cached, online: false };
      }
      if (this.#generation !== generation) throw new VaultLockedError();
      // another tab replaced the token while we fetched: this answer may not be ours to adopt
      if (token === null || this.#tokens.get() !== token) {
        restoreLocked();
        throw new VaultLockedError();
      }
      if (typeof source === "function") encKey = source(loaded.account);
      if (!encKey) throw new Error("no key");
      try {
        keys = unlockAccount(encKey, loaded.account);
      } catch (error) {
        restoreLocked();
        if (error instanceof CryptoError) throw new WrongPasswordError();
        throw error;
      }
      if (this.#generation !== generation) throw new VaultLockedError();
      this.#adopt(
        loaded,
        loaded.account,
        loaded.revision,
        loaded.items,
        loaded.folders,
        keys,
        token,
        loaded.online,
      );
    } finally {
      if (encKey) wipe(encKey);
      if (keys && this.#session?.keys !== keys) {
        wipe(keys.userKey);
        wipe(keys.privateKey);
      }
      if (this.#openingGeneration === generation) this.#openingGeneration = null;
    }
  }

  /**
   * The one place a session is built from server or cached records: swaps in the session, starts
   * the timers and publishes. Takes ownership of `keys`.
   */
  #adopt(
    meta: { userId: string; email: string; role: Role },
    account: SyncAccount,
    revision: number,
    items: ItemRecord[],
    folders: FolderRecord[],
    keys: AccountKeys,
    token: string,
    online: boolean,
  ): void {
    const decryptedItems = new Map(
      items.map((r) => [r.id, decryptItem(keys, meta.userId, r)] as const),
    );
    const decryptedFolders = new Map(
      folders.map((r) => [r.id, decryptFolder(keys, meta.userId, r)] as const),
    );
    this.#closeSession();
    const session: Session = {
      userId: meta.userId,
      email: meta.email,
      role: meta.role,
      settings: account.settings,
      account,
      records: this.#cache ? mirrorOf(items, folders) : null,
      keys,
      protectedUserKey: account.protectedUserKey,
      revision,
      items: decryptedItems,
      folders: decryptedFolders,
      online,
      token,
      conflictToken: {},
    };
    this.#session = session;
    this.#lastActivity = this.#clock.now();
    this.#armLockTimer();
    if (this.#syncIntervalMs > 0) {
      this.#syncTimer = this.#clock.setInterval(() => {
        // a timer delayed by sleep must lock, not sync with an expired deadline
        if (this.#deadlinePassed()) this.lock("timeout");
        else void this.#sync().catch(() => {});
      }, this.#syncIntervalMs);
    }
    if (online) this.#saveCache(session);
    this.#publish();
  }

  /** Best effort: a failing cache write must never fail an operation the server already accepted. */
  #saveCache(session: Session): void {
    if (!this.#cache || !session.records) return;
    try {
      this.#cache.save({
        userId: session.userId,
        email: session.email,
        role: session.role,
        account: { ...session.account, settings: session.settings },
        revision: session.revision,
        items: [...session.records.items.values()],
        folders: [...session.records.folders.values()],
      });
    } catch {}
  }

  /** Shared sync run; resolves true only when a response was applied to the current session. */
  #sync(): Promise<boolean> {
    const session = this.#session;
    if (!session) return Promise.resolve(false);
    if (this.#syncing && this.#syncingSession === session) return this.#syncing;
    const run: Promise<boolean> = this.#runSync(session).finally(() => {
      if (this.#syncing === run) {
        this.#syncing = null;
        this.#syncingSession = null;
      }
    });
    this.#syncing = run;
    this.#syncingSession = session;
    return run;
  }

  async #runSync(session: Session): Promise<boolean> {
    if (this.#replacedFromOutside(session)) return false;
    const keyAtStart = session.protectedUserKey;
    const settingsWritesAtStart = this.#settingsWrites;
    let response: SyncResponse;
    try {
      response = await this.api.sync(session.revision);
    } catch (error) {
      const unavailable =
        error instanceof NetworkError || (error instanceof ApiError && error.status >= 500);
      if (unavailable) {
        if (this.#session === session && session.online) {
          session.online = false;
          this.#publish();
        }
        return false;
      }
      if (this.#session !== session) throw error;
      this.#handleFailure(session, error);
      throw error;
    }
    if (this.#session !== session || this.#replacedFromOutside(session)) return false;
    // A response that overlapped our own password change may carry the old key; do not lock on it.
    const ownChange = this.#changingPassword > 0 || keyAtStart !== session.protectedUserKey;
    if (response.account.protectedUserKey !== session.protectedUserKey && !ownChange) {
      this.#cache?.clear(); // its wrapped key is no longer the account's
      this.lock("password-changed");
      return false;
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
    // Settings written locally while this request was in flight are newer than the response.
    if (session.records) session.records = mergeSync(session.records, response);
    // the account block is adopted only when it is not an echo of our own password change
    if (response.account.protectedUserKey === session.protectedUserKey) {
      session.account = response.account;
    }
    const keepLocalSettings = this.#settingsWrites !== settingsWritesAtStart;
    const timeoutChanged =
      !keepLocalSettings &&
      response.account.settings.lockTimeoutMinutes !== session.settings.lockTimeoutMinutes;
    if (!keepLocalSettings) session.settings = response.account.settings;
    session.revision = response.revision;
    session.online = true;
    if (timeoutChanged) this.#armLockTimer();
    this.#saveCache(session);
    this.#publish();
    return true;
  }

  /** Stores a fresh sign-in's token and revokes the stored one it replaces (best effort). */
  #adoptToken(token: string): void {
    const previous = this.#tokens.get();
    this.#tokens.set(token);
    // auth.logout never throws and clears the stored token only if it still is `previous`
    if (previous !== null && previous !== token) void this.auth.logout(previous);
  }

  /** Closes a live session before a new sign-in and publishes locked, so no stale plaintext stays. */
  #replaceOpenSession(): void {
    if (!this.#session) return;
    this.#closeSession();
    this.#setSnapshot({ state: "locked" });
  }

  #closeSession(): void {
    const session = this.#session;
    if (!session) return;
    wipe(session.keys.userKey);
    wipe(session.keys.privateKey);
    this.#session = null;
    this.#generation += 1;
    if (this.#lockTimer !== null) this.#clock.clearTimeout(this.#lockTimer);
    if (this.#syncTimer !== null) this.#clock.clearInterval(this.#syncTimer);
    this.#lockTimer = null;
    this.#syncTimer = null;
  }

  #setPending(encKey: Uint8Array, deadline: number): void {
    this.#pendingEncKey = encKey;
    this.#pendingDeadline = deadline;
    if (this.#pendingTimer !== null) this.#clock.clearTimeout(this.#pendingTimer);
    this.#pendingTimer = this.#clock.setTimeout(
      () => this.#discardPending(),
      Math.max(0, deadline - this.#clock.now()),
    );
  }

  #takePending(): Uint8Array | null {
    const encKey = this.#pendingEncKey;
    this.#pendingEncKey = null;
    if (this.#pendingTimer !== null) this.#clock.clearTimeout(this.#pendingTimer);
    this.#pendingTimer = null;
    return encKey;
  }

  #discardPending(): void {
    const encKey = this.#takePending();
    if (encKey) wipe(encKey);
  }

  #setSnapshot(next: VaultSnapshot): void {
    this.#snapshot = Object.freeze(next);
    for (const listener of this.#listeners) listener();
  }
}

function conflictRecord<T>(error: unknown): T | null {
  if (!(error instanceof ApiError) || error.code !== "conflict") return null;
  const current = error.extra.current;
  return typeof current === "object" && current !== null ? (current as T) : null;
}
