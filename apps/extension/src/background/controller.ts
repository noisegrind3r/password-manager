import {
  AuthService,
  createApiClient,
  type VaultItem,
  VaultLockedError,
  type VaultSnapshot,
  VaultStore,
} from "@pm/client";
import { type AccountKeys, fromBase64, toBase64, wipe } from "@pm/crypto";
import {
  type ItemPayload,
  type Match,
  matchItems,
  parseTotpSecret,
  planSave,
  sameUsername,
  siteOf,
  totpNow,
} from "@pm/vault";
import { z } from "zod";
import type { ContentRequest, ContentSender, ToContent } from "../shared/content-messages";
import type { ErrorCode, Failure, InlineKind, Request } from "../shared/messages";
import { toErrorCode } from "./errors";
import { commitSave, createDraft } from "./save";
import type { ExtensionStorage, StoredKeys } from "./storage";
import { type InlineSession, randomNonce, TabMemory } from "./tabs";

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
  /** With `target`, only that document of the tab is filled, matched by its URL (inline sessions). */
  fill(
    itemId: string,
    tabId: number,
    target?: { documentId: string; url: string },
  ): Promise<FillOutcome>;
  fillGenerated(
    tabId: number,
    documentId: string,
    origin: string,
    password: string,
  ): Promise<{ ok: true } | Failure>;
  fillOtp(
    itemId: string,
    tabId: number,
    target: { documentId: string; origin: string; url: string },
  ): Promise<{ ok: true } | Failure>;
  /** schedule.ts */
  onUnlockedChange(unlocked: boolean, lockTimeoutMinutes: number | null): void;
  /** A command to the content script of one frame and document; failures are ignored. */
  toContent(
    target: { tabId: number; frameId: number; documentId: string },
    message: ToContent,
  ): void;
  /**
   * A command to every frame of the tab, for a session the worker no longer knows (and so cannot
   * address by frame); only the content script holding the nonce acts on it.
   */
  toTab(tabId: number, message: ToContent): void;
  /** chrome.action.openPopup(); false if Chrome refused. */
  openPopup(): Promise<boolean>;
};
export type InlineRow = { id: string; name: string; username: string | null };
export type InlineContext =
  | { ok: true; kind: InlineKind; state: "setup" | "signed-out" | "locked" }
  | {
      ok: true;
      kind: "login" | "newPassword";
      state: "unlocked";
      online: boolean;
      domain: string | null;
      groups: { thisSite: InlineRow[]; sameDomain: InlineRow[] };
    }
  | {
      ok: true;
      kind: "otp";
      state: "unlocked";
      codes: (InlineRow & { code: string; secondsRemaining: number })[];
    }
  | {
      ok: true;
      kind: "save";
      state: "unlocked" | "locked" | "signed-out" | "setup";
      save:
        | {
            plan: "save" | "update" | "draft";
            host: string;
            name: string | null;
            username: string | null;
          }
        | { blocked: "locked" | "offline" }
        | null;
    };
type InlineRequest = Extract<Request, { nonce: string }>;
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
const closeCommand = (s: { nonce: string }): ToContent => ({ type: "closeInline", nonce: s.nonce });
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
  /** Inline sessions and per-tab memory; dropped whenever the vault leaves `unlocked`. */
  readonly #tabs: TabMemory;
  /** The save being written per banner session; a second confirm (double click) gets the same answer. */
  readonly #saving = new Map<string, Promise<unknown>>();

  private constructor(storage: ExtensionStorage, ports: ControllerPorts) {
    this.#storage = storage;
    this.#ports = ports;
    this.#tabs = new TabMemory({ now: ports.now, nonce: randomNonce });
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

  /** Requests from the extension's own pages; `inline*` ones are bound to the sender's tab. */
  async handle(request: Request, sender?: chrome.runtime.MessageSender): Promise<unknown> {
    try {
      if ("nonce" in request) return await this.#inline(request, sender?.tab?.id);
      return await this.#dispatch(request);
    } catch (error) {
      return failure(toErrorCode(error));
    } finally {
      await this.#effects;
    }
  }

  /**
   * Messages from content scripts on web pages. Replies carry only a nonce or null, `pending`,
   * or `ok`: nothing about the vault, not even whether it is locked.
   */
  async handleContent(request: ContentRequest, sender: ContentSender): Promise<unknown> {
    const { tabId } = sender;
    switch (request.type) {
      case "openInline": {
        const pending = request.kind === "save" ? this.#tabs.pending(tabId) : null;
        if (request.kind === "save" && (sender.frameId !== 0 || !pending)) {
          return { ok: true, nonce: null };
        }
        // a replaced session is the same frame reopening: its nonce is dropped, and no
        // closeInline is sent (the frame already shows, or is about to show, the new list)
        const { session } = this.#tabs.openSession({
          tabId,
          frameId: sender.frameId,
          documentId: sender.documentId,
          origin: sender.origin,
          url: sender.url,
          kind: request.kind,
          ...(pending ? { pending } : {}),
        });
        return { ok: true, nonce: session.nonce };
      }
      case "submitted": {
        const password = request.newPassword ?? request.password;
        const username =
          request.username?.trim() || this.#tabs.firstStep(tabId, site(sender.url)) || null;
        const snapshot = this.#store?.getSnapshot();
        const at = this.#ports.now();
        if (snapshot?.state !== "unlocked") {
          this.#tabs.setPending(tabId, { blocked: "locked", at });
        } else if (!snapshot.online) {
          this.#tabs.setPending(tabId, { blocked: "offline", at });
        } else if (this.#planFor(tabId, sender.url, username, password).kind === "none") {
          // already saved as typed: no banner (the page knows what it typed, the reply is the same)
          this.#tabs.takePending(tabId);
        } else {
          this.#tabs.setPending(tabId, { blocked: false, url: sender.url, username, password, at });
        }
        return OK;
      }
      case "firstStep":
        this.#tabs.setFirstStep(tabId, site(sender.url), request.username.trim());
        return OK;
      case "pendingSave":
        return { ok: true, pending: this.#tabs.pending(tabId) !== null };
    }
  }

  /** chrome.tabs.onRemoved: the tab's memory goes, its sessions are closed. */
  forgetTab(tabId: number): void {
    for (const s of this.#tabs.forgetTab(tabId)) this.#ports.toContent(s, closeCommand(s));
  }

  /** For fill.ts: the first-step username of the tab, if it was given on this page's site. */
  preferredUsername(tabId: number, url: string): string | null {
    try {
      return this.#tabs.firstStep(tabId, site(url));
    } catch {
      return null;
    }
  }

  /** For fill.ts: remembers the filled record for the tab's code field, unless a lock came first. */
  onFilled(tabId: number, itemId: string): void {
    if (this.#store?.getSnapshot().state !== "unlocked") return;
    this.#tabs.setLastFilled(tabId, itemId);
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

  async #dispatch(request: Exclude<Request, InlineRequest>): Promise<unknown> {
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

  // --- inline iframe ------------------------------------------------------------------------

  /** Every fill goes to the session's own document; the session is closed after a success. */
  async #inline(request: InlineRequest, senderTabId: number | undefined): Promise<unknown> {
    const s = this.#tabs.session(request.nonce, senderTabId);
    if (!s) {
      // a worker restart or TTL forgot the session: its frame would stay open for good
      if (senderTabId !== undefined) {
        this.#ports.toTab(senderTabId, { type: "closeInline", nonce: request.nonce });
      }
      return failure("inline_expired");
    }
    switch (request.type) {
      case "inlineContext":
        return this.#inlineContext(s);
      case "inlineFill":
        return this.#closeOnSuccess(
          s,
          await this.#ports.fill(request.id, s.tabId, { documentId: s.documentId, url: s.url }),
        );
      case "inlineOtp":
        return this.#closeOnSuccess(
          s,
          await this.#ports.fillOtp(request.id, s.tabId, {
            documentId: s.documentId,
            origin: s.origin,
            url: s.url,
          }),
        );
      case "inlineUseGenerated":
        return this.#inlineUseGenerated(s, request.password);
      case "inlineSave":
        return this.#inlineSave(s, request.decision);
      case "inlineClose":
        this.#close(s);
        return OK;
      case "inlineUnlock":
        return { ok: true, opened: await this.#ports.openPopup() };
      case "inlineResize":
        this.#ports.toContent(s, { type: "resizeInline", nonce: s.nonce, height: request.height });
        return OK;
    }
  }

  #close(s: InlineSession): void {
    this.#tabs.closeSession(s.nonce);
    this.#ports.toContent(s, closeCommand(s));
  }

  #closeOnSuccess<T extends { ok: boolean }>(s: InlineSession, outcome: T): T {
    if (outcome.ok) this.#close(s);
    return outcome;
  }

  async #inlineContext(s: InlineSession): Promise<InlineContext> {
    const snapshot = this.#store?.getSnapshot();
    const state: "setup" | "signed-out" | "locked" | "unlocked" =
      !snapshot || this.#storage.serverUrl() === null ? "setup" : snapshot.state;
    if (s.kind === "save") return { ok: true, kind: "save", state, save: this.#savePrompt(s) };
    if (state !== "unlocked") return { ok: true, kind: s.kind, state };
    const online = snapshot?.state === "unlocked" && snapshot.online;
    const live = this.#liveItems();
    const found = matchItems(s.url, live);
    const rows = new Map(live.map((item) => [item.id, inlineRow(item)]));
    const toRows = (matches: Match[]) =>
      matches.map((m) => rows.get(m.id)).filter((r): r is InlineRow => r !== undefined);

    if (s.kind === "otp") {
      const secrets = new Map<string, string>();
      for (const item of live) {
        if (item.payload.type === "login" && item.payload.login.totp) {
          secrets.set(item.id, item.payload.login.totp);
        }
      }
      const candidates = toRows([...found.thisSite, ...found.sameDomain]).filter((r) =>
        secrets.has(r.id),
      );
      const last = this.#tabs.lastFilled(s.tabId);
      const ordered = [
        ...candidates.filter((r) => r.id === last),
        ...candidates.filter((r) => r.id !== last),
      ];
      const now = this.#ports.now();
      const codes: (InlineRow & { code: string; secondsRemaining: number })[] = [];
      for (const row of ordered) {
        try {
          const secret = parseTotpSecret(secrets.get(row.id) ?? "");
          codes.push({ ...row, ...(await totpNow(secret, now)) });
        } catch {
          // a malformed secret is left out of the list
        }
      }
      return { ok: true, kind: "otp", state: "unlocked", codes };
    }

    const preferred = this.#tabs.firstStep(s.tabId, site(s.url));
    const firstStepFirst = (list: InlineRow[]) => [
      ...list.filter((r) => sameUsername(r.username, preferred)),
      ...list.filter((r) => !sameUsername(r.username, preferred)),
    ];
    return {
      ok: true,
      kind: s.kind,
      state: "unlocked",
      online,
      domain: found.domain,
      groups: {
        thisSite: firstStepFirst(toRows(found.thisSite)),
        sameDomain: firstStepFirst(toRows(found.sameDomain)),
      },
    };
  }

  /** What the save banner offers for the submit it was opened for. Never the password itself. */
  #savePrompt(s: InlineSession): Extract<InlineContext, { kind: "save" }>["save"] {
    const pending = s.pending;
    if (!pending) return null;
    if (pending.blocked) return { blocked: pending.blocked };
    if (this.#store?.getSnapshot().state !== "unlocked") return { blocked: "locked" };
    const plan = this.#planFor(s.tabId, pending.url, pending.username, pending.password);
    if (plan.kind === "none") {
      // saved meanwhile (a sync): the banner closes, and no later page load reopens it
      this.#tabs.dropPending(s.tabId, pending);
      return null;
    }
    const name =
      plan.kind === "save"
        ? null
        : (this.#liveItems().find((i) => i.id === plan.id)?.payload.name ?? null);
    return { plan: plan.kind, host: new URL(pending.url).host, name, username: pending.username };
  }

  #planFor(tabId: number, url: string, username: string | null, password: string) {
    return planSave({
      pageUrl: url,
      username,
      password,
      items: this.#liveItems(),
      draft: this.#draftFor(tabId, url),
    });
  }

  /** The tab's draft, only if it was made on the same site as `url`. */
  #draftFor(tabId: number, url: string): { id: string; password: string } | null {
    const draft = this.#tabs.draft(tabId);
    return draft && draft.site === site(url) ? { id: draft.id, password: draft.password } : null;
  }

  /** The draft record is created first; the password is filled only after it is on the server. */
  async #inlineUseGenerated(s: InlineSession, password: string): Promise<unknown> {
    const store = this.#store;
    const snapshot = store?.getSnapshot();
    if (!store || snapshot?.state !== "unlocked") return failure("locked");
    if (!snapshot.online) return failure("server_unreachable");
    // a retry after a failed fill: the draft with this password is already on the server
    const known = this.#tabs.draft(s.tabId);
    if (known?.password !== password || known.site !== site(s.url)) {
      const draft = await createDraft(store, {
        url: s.url,
        username: this.#tabs.firstStep(s.tabId, site(s.url)),
        password,
      });
      if (!draft.ok) return failure(draft.error);
      // a lock or close while the draft was being written: the draft stays on the server, but
      // nothing goes into the cleared tab memory or the page
      if (store !== this.#store || store.getSnapshot().state !== "unlocked") {
        return failure("locked");
      }
      if (!this.#tabs.session(s.nonce, s.tabId)) return failure("inline_expired");
      this.#tabs.setDraft(s.tabId, { id: draft.id, password, site: site(s.url) });
    }
    return this.#closeOnSuccess(
      s,
      await this.#ports.fillGenerated(s.tabId, s.documentId, s.origin, password),
    );
  }

  /**
   * The banner's own pending submit is written, however long the banner has been open. A failed
   * write keeps it so the banner can retry; while this banner's write runs, any decision of the same banner gets its answer.
   */
  async #inlineSave(s: InlineSession, decision: "confirm" | "dismiss"): Promise<unknown> {
    const running = this.#saving.get(s.nonce);
    if (running) return running;
    if (decision === "dismiss") {
      if (s.pending) this.#tabs.dropPending(s.tabId, s.pending);
      this.#close(s);
      return OK;
    }
    const run = this.#confirmSave(s).finally(() => {
      if (this.#saving.get(s.nonce) === run) this.#saving.delete(s.nonce);
    });
    this.#saving.set(s.nonce, run);
    return run;
  }

  async #confirmSave(s: InlineSession): Promise<unknown> {
    const store = this.#store;
    const pending = s.pending;
    if (!pending) return failure("inline_expired");
    if (pending.blocked === "offline") return failure("server_unreachable");
    if (!store || pending.blocked) return failure("locked");
    const result = await commitSave(store, pending, this.#draftFor(s.tabId, pending.url));
    if (!result.ok) return failure(result.error);
    this.#tabs.dropPending(s.tabId, pending);
    this.#close(s);
    return OK;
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
        // a run superseded by setServer must not start the new store's cooldown
        if (this.#syncing !== run) return;
        this.#syncing = null;
        this.#syncedAt = this.#ports.now();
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
    if (previous === "unlocked") {
      // lock or sign-out: every list and banner closes, the tab memory is forgotten
      for (const s of this.#tabs.clear()) this.#ports.toContent(s, closeCommand(s));
    }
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

function inlineRow(item: LiveItem): InlineRow {
  const { payload } = item;
  return {
    id: item.id,
    name: payload.name,
    username: (payload.type === "login" && payload.login.username) || null,
  };
}

/** The eTLD+1 the tab memory keys first-step usernames and drafts by. */
function site(url: string): string {
  return siteOf(new URL(url));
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
