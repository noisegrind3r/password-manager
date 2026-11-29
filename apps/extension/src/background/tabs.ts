import type { InlineKind } from "../shared/messages";

export type PendingSave =
  | { blocked: false; url: string; username: string | null; password: string; at: number }
  | { blocked: "locked" | "offline"; at: number };
export type InlineSession = {
  nonce: string;
  tabId: number;
  frameId: number;
  documentId: string;
  origin: string;
  url: string;
  kind: InlineKind;
  createdAt: number;
  /** A save banner holds its pending submit for as long as it is open, past the 60 s. */
  pending?: PendingSave;
};
export type Draft = { id: string; password: string; site: string; at: number };

const SESSION_TTL = 10 * 60_000;
const PENDING_TTL = 60_000;
const FIRST_STEP_TTL = 10 * 60_000;
const LAST_FILLED_TTL = 5 * 60_000;
const DRAFT_TTL = 60 * 60_000;

export function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** In-memory per-tab state of the service worker; never persisted. */
export class TabMemory {
  private sessions = new Map<string, InlineSession>();
  private pendings = new Map<number, PendingSave>();
  private firstSteps = new Map<number, { site: string; username: string; at: number }>();
  private lastFilleds = new Map<number, { id: string; at: number }>();
  private drafts = new Map<number, Draft>();

  constructor(private deps: { now(): number; nonce(): string }) {}

  private fresh(at: number, ttl: number): boolean {
    return this.deps.now() - at <= ttl;
  }

  /** Drops every expired entry, so nothing outlives its lifetime just because it is never read. */
  private sweep(): void {
    for (const [nonce, s] of this.sessions) {
      if (!this.fresh(s.createdAt, SESSION_TTL)) this.sessions.delete(nonce);
    }
    const expire = <T extends { at: number }>(map: Map<number, T>, ttl: number) => {
      for (const [tabId, entry] of map) if (!this.fresh(entry.at, ttl)) map.delete(tabId);
    };
    expire(this.pendings, PENDING_TTL);
    expire(this.firstSteps, FIRST_STEP_TTL);
    expire(this.lastFilleds, LAST_FILLED_TTL);
    expire(this.drafts, DRAFT_TTL);
  }

  openSession(s: Omit<InlineSession, "nonce" | "createdAt">): {
    session: InlineSession;
    replaced: InlineSession | null;
  } {
    if (s.kind === "save" && s.frameId !== 0) throw new Error("save outside top frame");
    this.sweep();
    let replaced: InlineSession | null = null;
    for (const [nonce, old] of this.sessions) {
      if (old.tabId === s.tabId && old.frameId === s.frameId) {
        replaced = old;
        this.sessions.delete(nonce);
      }
    }
    const session: InlineSession = { ...s, nonce: this.deps.nonce(), createdAt: this.deps.now() };
    this.sessions.set(session.nonce, session);
    return { session, replaced };
  }

  session(nonce: string, senderTabId: number | undefined): InlineSession | null {
    const s = this.sessions.get(nonce);
    if (!s) return null;
    if (!this.fresh(s.createdAt, SESSION_TTL)) {
      this.sessions.delete(nonce);
      return null;
    }
    return s.tabId === senderTabId ? s : null;
  }

  closeSession(nonce: string): InlineSession | null {
    const s = this.sessions.get(nonce) ?? null;
    this.sessions.delete(nonce);
    return s;
  }

  setPending(tabId: number, pending: PendingSave): void {
    this.sweep();
    this.pendings.set(tabId, pending);
  }
  pending(tabId: number): PendingSave | null {
    const p = this.pendings.get(tabId);
    if (!p) return null;
    if (!this.fresh(p.at, PENDING_TTL)) {
      this.pendings.delete(tabId);
      return null;
    }
    return p;
  }
  takePending(tabId: number): PendingSave | null {
    const p = this.pending(tabId);
    this.pendings.delete(tabId);
    return p;
  }
  /** Removes the tab's pending submit only if it is still `pending` (not a newer one). */
  dropPending(tabId: number, pending: PendingSave): void {
    if (this.pendings.get(tabId) === pending) this.pendings.delete(tabId);
  }

  setFirstStep(tabId: number, site: string, username: string): void {
    this.sweep();
    this.firstSteps.set(tabId, { site, username, at: this.deps.now() });
  }
  firstStep(tabId: number, site: string): string | null {
    const f = this.firstSteps.get(tabId);
    if (!f) return null;
    if (!this.fresh(f.at, FIRST_STEP_TTL)) {
      this.firstSteps.delete(tabId);
      return null;
    }
    return f.site === site ? f.username : null;
  }

  setLastFilled(tabId: number, id: string): void {
    this.sweep();
    this.lastFilleds.set(tabId, { id, at: this.deps.now() });
  }
  lastFilled(tabId: number): string | null {
    const l = this.lastFilleds.get(tabId);
    if (!l) return null;
    if (!this.fresh(l.at, LAST_FILLED_TTL)) {
      this.lastFilleds.delete(tabId);
      return null;
    }
    return l.id;
  }

  setDraft(tabId: number, draft: Omit<Draft, "at">): void {
    this.sweep();
    this.drafts.set(tabId, { ...draft, at: this.deps.now() });
  }
  draft(tabId: number): Draft | null {
    const d = this.drafts.get(tabId);
    if (!d) return null;
    if (!this.fresh(d.at, DRAFT_TTL)) {
      this.drafts.delete(tabId);
      return null;
    }
    return d;
  }

  forgetTab(tabId: number): InlineSession[] {
    const gone: InlineSession[] = [];
    for (const [nonce, s] of this.sessions) {
      if (s.tabId === tabId) {
        gone.push(s);
        this.sessions.delete(nonce);
      }
    }
    this.pendings.delete(tabId);
    this.firstSteps.delete(tabId);
    this.lastFilleds.delete(tabId);
    this.drafts.delete(tabId);
    return gone;
  }

  clear(): InlineSession[] {
    const all = [...this.sessions.values()];
    this.sessions.clear();
    this.pendings.clear();
    this.firstSteps.clear();
    this.lastFilleds.clear();
    this.drafts.clear();
    return all;
  }
}
