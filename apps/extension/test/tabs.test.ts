import { beforeEach, describe, expect, test } from "vitest";
import { randomNonce, TabMemory } from "../src/background/tabs";

let now = 0;
let seq = 0;
let mem: TabMemory;
const base = {
  tabId: 1,
  frameId: 0,
  documentId: "D",
  origin: "https://a.com",
  url: "https://a.com/",
  kind: "login" as const,
};
const MIN = 60_000;

beforeEach(() => {
  now = 0;
  seq = 0;
  mem = new TabMemory({ now: () => now, nonce: () => "n".repeat(21) + (seq++ % 10) });
});

describe("sessions", () => {
  test("found by the owning tab only", () => {
    const { session, replaced } = mem.openSession(base);
    expect(replaced).toBeNull();
    expect(mem.session(session.nonce, 1)).toEqual(session);
    expect(mem.session(session.nonce, 2)).toBeNull();
    expect(mem.session(session.nonce, undefined)).toBeNull();
  });
  test("same (tab, frame) replaces the previous session", () => {
    const a = mem.openSession(base).session;
    const { session: b, replaced } = mem.openSession(base);
    expect(replaced).toEqual(a);
    expect(mem.session(a.nonce, 1)).toBeNull();
    expect(mem.session(b.nonce, 1)).toEqual(b);
  });
  test("different frames of one tab coexist", () => {
    const a = mem.openSession(base).session;
    const b = mem.openSession({ ...base, frameId: 2 }).session;
    expect(mem.session(a.nonce, 1)).not.toBeNull();
    expect(mem.session(b.nonce, 1)).not.toBeNull();
  });
  test("expires after 10 minutes", () => {
    const a = mem.openSession(base).session;
    now = 10 * MIN;
    expect(mem.session(a.nonce, 1)).not.toBeNull();
    now = 10 * MIN + 1;
    expect(mem.session(a.nonce, 1)).toBeNull();
  });
  test("save outside the top frame throws", () => {
    expect(() => mem.openSession({ ...base, kind: "save", frameId: 3 })).toThrow(
      "save outside top frame",
    );
  });
  test("closeSession returns and removes", () => {
    const a = mem.openSession(base).session;
    expect(mem.closeSession(a.nonce)).toEqual(a);
    expect(mem.session(a.nonce, 1)).toBeNull();
    expect(mem.closeSession(a.nonce)).toBeNull();
  });
});

describe("per-tab memory", () => {
  const pend = {
    blocked: false as const,
    url: "https://a.com/",
    username: "u",
    password: "p",
    at: 0,
  };
  test("pending expires after 60 s; takePending removes", () => {
    mem.setPending(1, pend);
    now = 60_000;
    expect(mem.pending(1)).toEqual(pend);
    now = 60_001;
    expect(mem.pending(1)).toBeNull();
    now = 0;
    mem.setPending(1, pend);
    expect(mem.takePending(1)).toEqual(pend);
    expect(mem.pending(1)).toBeNull();
  });
  test("first step: same site within 10 min only", () => {
    mem.setFirstStep(1, "a.com", "bob");
    expect(mem.firstStep(1, "a.com")).toBe("bob");
    expect(mem.firstStep(1, "b.com")).toBeNull();
    now = 10 * MIN + 1;
    expect(mem.firstStep(1, "a.com")).toBeNull();
  });
  test("lastFilled expires after 5 min, draft after 1 h", () => {
    mem.setLastFilled(1, "x");
    mem.setDraft(1, { id: "x", password: "p", site: "a.com" });
    now = 5 * MIN;
    expect(mem.lastFilled(1)).toBe("x");
    now = 5 * MIN + 1;
    expect(mem.lastFilled(1)).toBeNull();
    expect(mem.draft(1)).not.toBeNull();
    now = 60 * MIN + 1;
    expect(mem.draft(1)).toBeNull();
  });
  test("expired entries of every tab are swept on the next write, unread", () => {
    const internals = mem as unknown as Record<string, Map<unknown, unknown>>;
    const sizes = () =>
      ["sessions", "pendings", "firstSteps", "lastFilleds", "drafts"].map(
        (k) => internals[k]?.size,
      );
    mem.openSession(base);
    mem.setPending(1, pend);
    mem.setFirstStep(1, "a.com", "bob");
    mem.setLastFilled(1, "x");
    mem.setDraft(1, { id: "x", password: "p", site: "a.com" });
    now = 60_001; // the pending submit expired
    mem.setLastFilled(2, "y");
    expect(sizes()).toEqual([1, 0, 1, 2, 1]);
    now = 10 * MIN + 1; // session, first step and the first lastFilled expired
    mem.openSession({ ...base, tabId: 3 });
    expect(sizes()).toEqual([1, 0, 0, 0, 1]);
    now = 60 * MIN + 1; // the draft too
    mem.setPending(4, { ...pend, at: now });
    expect(sizes()).toEqual([0, 1, 0, 0, 0]);
  });
  test("dropPending removes only the same pending submit", () => {
    mem.setPending(1, pend);
    mem.dropPending(1, { ...pend });
    expect(mem.pending(1)).toBe(pend);
    mem.dropPending(1, pend);
    expect(mem.pending(1)).toBeNull();
  });
  function fill(tab: number) {
    mem.setPending(tab, pend);
    mem.setFirstStep(tab, "a.com", "bob");
    mem.setDraft(tab, { id: "x", password: "p", site: "a.com" });
    mem.setLastFilled(tab, "x");
  }
  test("two tabs are isolated", () => {
    fill(1);
    expect(mem.pending(2)).toBeNull();
    expect(mem.firstStep(2, "a.com")).toBeNull();
    expect(mem.draft(2)).toBeNull();
    expect(mem.lastFilled(2)).toBeNull();
  });
  test("forgetTab returns its sessions and clears only that tab", () => {
    const a = mem.openSession(base).session;
    const b = mem.openSession({ ...base, tabId: 2 }).session;
    fill(1);
    fill(2);
    expect(mem.forgetTab(1)).toEqual([a]);
    expect(mem.pending(1)).toBeNull();
    expect(mem.firstStep(1, "a.com")).toBeNull();
    expect(mem.draft(1)).toBeNull();
    expect(mem.lastFilled(1)).toBeNull();
    expect(mem.pending(2)).not.toBeNull();
    expect(mem.draft(2)).not.toBeNull();
    expect(mem.session(b.nonce, 2)).not.toBeNull();
  });
  test("clear returns every session and wipes everything", () => {
    const a = mem.openSession(base).session;
    mem.openSession({ ...base, tabId: 2 });
    fill(1);
    expect(mem.clear()).toHaveLength(2);
    expect(mem.pending(1)).toBeNull();
    expect(mem.draft(1)).toBeNull();
    expect(mem.session(a.nonce, 1)).toBeNull();
  });
});

test("randomNonce is 22 base64url chars and unique", () => {
  const a = randomNonce();
  expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(randomNonce()).not.toBe(a);
});
