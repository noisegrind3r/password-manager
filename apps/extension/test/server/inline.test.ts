import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { startTestServer, type TestServer } from "@pm/server/testing";
import type { ItemPayload } from "@pm/vault";
import { afterEach, beforeEach, describe, expect, inject, test, vi } from "vitest";
import { type ControllerPorts, ExtensionController } from "../../src/background/controller";
import { openStorage } from "../../src/background/storage";
import type { ContentSender } from "../../src/shared/content-messages";
import { fakeStorageArea } from "../fake-chrome";

const PASSWORD = "correct horse battery staple 1";
const PAGE = "https://login.a.localhost/signin?next=/inbox";
const ORIGIN = "https://login.a.localhost";
const TAB_ID = 7;
const DRAFT_NAME = "Сгенерированный пароль · login.a.localhost";

type Env = { server: TestServer };

function useServer(): Env {
  const env = {} as Env;
  beforeEach(async () => {
    env.server = await startTestServer({ databaseUrl: inject("databaseUrl") });
  });
  afterEach(async () => {
    await env.server.close();
  });
  return env;
}

function plainClient(server: TestServer) {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: server.baseUrl, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, syncIntervalMs: 0 });
  return { store, auth };
}

const login = (username: string, password: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name: "Mail",
  favorite: false,
  login: { username, password, uris: [{ uri: ORIGIN, match: "domain" }] },
  passwordHistory: [],
});

/** Registers a user with the given logins, signs the plain client out. */
async function register(server: TestServer, ...seeds: ItemPayload[]): Promise<string> {
  const email = `user-${crypto.randomUUID()}@example.com`;
  const client = plainClient(server);
  await client.auth.register(email, PASSWORD, await server.createInvite());
  const result = await client.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
  if (result.status !== "ok") throw new Error("expected sign-in without 2FA");
  for (const seed of seeds) await client.store.createItem(seed);
  await client.store.signOut();
  return email;
}

/** What the server holds, read through a separate client. */
async function serverItems(server: TestServer, email: string) {
  const client = plainClient(server);
  await client.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
  const snapshot = client.store.getSnapshot();
  if (snapshot.state !== "unlocked") throw new Error("expected unlocked");
  const items = snapshot.items.flatMap((i) =>
    i.status === "ok" && i.deletedAt === null && i.payload.type === "login"
      ? [{ id: i.id, payload: i.payload }]
      : [],
  );
  await client.store.signOut();
  return items;
}

type Net = { failWrites: boolean; skewMs: number; hold: Promise<void> | null; held: number };

function stubPorts(env: Net) {
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const write = init?.method === "POST" && String(input).includes("/items");
      if (env.failWrites && write) throw new TypeError("Failed to fetch");
      if (env.hold && write) {
        env.held += 1;
        await env.hold;
      }
      return fetch(input, init);
    },
    now: () => Date.now() + env.skewMs,
    activeTab: vi.fn(async () => ({ id: TAB_ID, url: PAGE })),
    copy: vi.fn(async (_text: string) => {}),
    clipboardDone: vi.fn(async (_seq: number) => {}),
    fill: vi.fn(async () => ({ ok: false as const, error: "not_fillable" as const })),
    fillGenerated: vi.fn(async () => ({ ok: true as const })),
    fillOtp: vi.fn(async () => ({ ok: true as const })),
    toContent: vi.fn(),
    toTab: vi.fn(),
    openPopup: vi.fn(async () => true),
    onUnlockedChange: vi.fn(),
  } satisfies ControllerPorts;
}

async function setup(env: Env, email: string | null) {
  const net: Net = { failWrites: false, skewMs: 0, hold: null, held: 0 };
  const ports = stubPorts(net);
  const storage = await openStorage({
    local: fakeStorageArea({ serverUrl: env.server.url }),
    session: fakeStorageArea(),
  });
  const c = await ExtensionController.create(storage, ports);
  if (email) expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toEqual(OK);
  return { c, ports, net };
}

const OK = { ok: true };
const frame = (frameId = 0, documentId = "DOC-1"): ContentSender => ({
  tabId: TAB_ID,
  frameId,
  documentId,
  url: PAGE,
  origin: ORIGIN,
});
const fromTab = (id = TAB_ID) => ({ tab: { id } }) as chrome.runtime.MessageSender;

async function open(
  c: ExtensionController,
  kind: "login" | "newPassword" | "otp" | "save",
  f = frame(),
) {
  const answer = (await c.handleContent({ type: "openInline", kind }, f)) as {
    ok: true;
    nonce: string | null;
  };
  expect(answer.ok).toBe(true);
  return answer.nonce;
}

async function submitAndConfirm(
  c: ExtensionController,
  submitted: { username?: string; password: string; newPassword?: string },
) {
  expect(await c.handleContent({ type: "submitted", ...submitted }, frame())).toEqual(OK);
  expect(await c.handleContent({ type: "pendingSave" }, frame())).toEqual({
    ok: true,
    pending: true,
  });
  const nonce = await open(c, "save");
  if (!nonce) throw new Error("expected a save session");
  const context = await c.handle({ type: "inlineContext", nonce }, fromTab());
  const answer = await c.handle({ type: "inlineSave", nonce, decision: "confirm" }, fromTab());
  return { nonce, context, answer };
}

describe("inline sessions and saving", () => {
  const env = useServer();

  test("a submit on a new site saves a record named by host with the page URI", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const { nonce, context, answer } = await submitAndConfirm(c, {
      username: " alice ",
      password: "new-secret",
    });
    expect(context).toEqual({
      ok: true,
      kind: "save",
      state: "unlocked",
      save: { plan: "save", host: "login.a.localhost", name: null, username: "alice" },
    });
    expect(JSON.stringify(context)).not.toContain("new-secret");
    expect(answer).toEqual(OK);
    expect(ports.toContent).toHaveBeenCalledWith(
      expect.objectContaining({ nonce, documentId: "DOC-1" }),
      { type: "closeInline", nonce },
    );
    expect(await c.handleContent({ type: "pendingSave" }, frame())).toEqual({
      ok: true,
      pending: false,
    });
    const items = await serverItems(env.server, email);
    expect(items).toHaveLength(1);
    expect(items[0]?.payload).toMatchObject({
      name: "login.a.localhost",
      login: {
        username: "alice",
        password: "new-secret",
        uris: [{ uri: "https://login.a.localhost/signin", match: "domain" }],
      },
    });
  });

  test("a new password for a known username updates the record and keeps the old one in history", async () => {
    const email = await register(env.server, login("alice", "old"));
    const { c } = await setup(env, email);
    const { context, answer } = await submitAndConfirm(c, { username: "alice", password: "new" });
    expect(context).toMatchObject({ save: { plan: "update", name: "Mail" } });
    expect(answer).toEqual(OK);
    const items = await serverItems(env.server, email);
    expect(items).toHaveLength(1);
    expect(items[0]?.payload).toMatchObject({ login: { password: "new" } });
    expect(items[0]?.payload.passwordHistory[0]?.password).toBe("old");
  });

  test("a generated password becomes a draft, and its submit renames it instead of a second record", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "newPassword", frame(3, "DOC-IFRAME"));
    if (!nonce) throw new Error("expected a session");
    expect(
      await c.handle({ type: "inlineUseGenerated", nonce, password: "Gen-pass-123456" }, fromTab()),
    ).toEqual(OK);
    expect(ports.fillGenerated).toHaveBeenCalledWith(
      TAB_ID,
      "DOC-IFRAME",
      ORIGIN,
      "Gen-pass-123456",
    );
    expect((await serverItems(env.server, email)).map((i) => i.payload.name)).toEqual([DRAFT_NAME]);

    const { context, answer } = await submitAndConfirm(c, {
      username: "bob",
      password: "old-pass",
      newPassword: "Gen-pass-123456",
    });
    expect(context).toMatchObject({ save: { plan: "draft", name: DRAFT_NAME, username: "bob" } });
    expect(answer).toEqual(OK);
    const items = await serverItems(env.server, email);
    expect(items).toHaveLength(1);
    expect(items[0]?.payload).toMatchObject({
      name: "login.a.localhost",
      login: { username: "bob", password: "Gen-pass-123456" },
    });
  });

  test("when the draft cannot be created, nothing is filled", async () => {
    const email = await register(env.server);
    const { c, ports, net } = await setup(env, email);
    const nonce = await open(c, "newPassword");
    if (!nonce) throw new Error("expected a session");
    net.failWrites = true;
    expect(
      await c.handle({ type: "inlineUseGenerated", nonce, password: "Gen-pass-123456" }, fromTab()),
    ).toEqual({ ok: false, error: "save_failed" });
    expect(ports.fillGenerated).not.toHaveBeenCalled();
    net.failWrites = false;
    expect(await serverItems(env.server, email)).toEqual([]);
  });

  test("a submit while locked only records that it cannot be saved", async () => {
    const email = await register(env.server);
    const { c } = await setup(env, email);
    expect(await c.handle({ type: "lock" })).toEqual(OK);
    expect(
      await c.handleContent({ type: "submitted", username: "alice", password: "pw" }, frame()),
    ).toEqual(OK);
    const nonce = await open(c, "save");
    if (!nonce) throw new Error("expected a save session");
    expect(await c.handle({ type: "inlineContext", nonce }, fromTab())).toEqual({
      ok: true,
      kind: "save",
      state: "locked",
      save: { blocked: "locked" },
    });
    expect(await c.handle({ type: "inlineSave", nonce, decision: "confirm" }, fromTab())).toEqual({
      ok: false,
      error: "locked",
    });
    // a list opened while locked still gets a nonce: the content script learns nothing
    expect(await open(c, "login", frame(2, "DOC-2"))).toEqual(expect.any(String));
    expect(await serverItems(env.server, email)).toEqual([]);
  });

  test("a save session needs a pending submit and the top frame", async () => {
    const email = await register(env.server);
    const { c } = await setup(env, email);
    expect(await open(c, "save")).toBeNull();
    await c.handleContent({ type: "submitted", password: "pw" }, frame());
    expect(await open(c, "save", frame(4, "DOC-4"))).toBeNull();
    expect(await open(c, "save")).toEqual(expect.any(String));
  });

  test("a nonce is accepted only from its own tab", async () => {
    const email = await register(env.server, login("alice", "pw"));
    const { c } = await setup(env, email);
    const nonce = await open(c, "login");
    if (!nonce) throw new Error("expected a session");
    expect(await c.handle({ type: "inlineContext", nonce }, fromTab(8))).toEqual({
      ok: false,
      error: "inline_expired",
    });
    expect(await c.handle({ type: "inlineContext", nonce })).toEqual({
      ok: false,
      error: "inline_expired",
    });
    expect(await c.handle({ type: "inlineContext", nonce }, fromTab())).toMatchObject({
      ok: true,
      kind: "login",
      state: "unlocked",
      online: true,
      domain: "a.localhost",
      groups: { thisSite: [{ name: "Mail", username: "alice" }], sameDomain: [] },
    });
  });

  test("a fill from the list goes to the session document and closes the list", async () => {
    const email = await register(env.server, login("alice", "pw"));
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "login", frame(5, "DOC-5"));
    if (!nonce) throw new Error("expected a session");
    const context = (await c.handle({ type: "inlineContext", nonce }, fromTab())) as {
      groups: { thisSite: { id: string }[] };
    };
    const id = context.groups.thisSite[0]?.id ?? "";
    ports.fill.mockResolvedValueOnce({ ok: false, error: "no_fields" } as never);
    expect(await c.handle({ type: "inlineFill", nonce, id }, fromTab())).toEqual({
      ok: false,
      error: "no_fields",
    });
    ports.fill.mockResolvedValueOnce({
      ok: true,
      filled: ["password"],
      totpCopied: false,
    } as never);
    expect(await c.handle({ type: "inlineFill", nonce, id }, fromTab())).toMatchObject({
      ok: true,
    });
    expect(ports.fill).toHaveBeenLastCalledWith(id, TAB_ID, { documentId: "DOC-5", url: PAGE });
    expect(await c.handle({ type: "inlineContext", nonce }, fromTab())).toEqual({
      ok: false,
      error: "inline_expired",
    });
  });

  test("a lock closes every session and sends closeInline to each", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const a = await open(c, "login", frame(0, "DOC-A"));
    const b = await open(c, "otp", frame(6, "DOC-B"));
    expect(await c.handle({ type: "lock" })).toEqual(OK);
    for (const [nonce, documentId] of [
      [a, "DOC-A"],
      [b, "DOC-B"],
    ] as const) {
      expect(ports.toContent).toHaveBeenCalledWith(expect.objectContaining({ nonce, documentId }), {
        type: "closeInline",
        nonce,
      });
      expect(await c.handle({ type: "inlineContext", nonce: nonce ?? "" }, fromTab())).toEqual({
        ok: false,
        error: "inline_expired",
      });
    }
  });

  test("a resize goes to the session frame and carries the session nonce", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "login", frame(3, "DOC-3"));
    if (!nonce) throw new Error("expected a session");
    expect(await c.handle({ type: "inlineResize", nonce, height: 180 }, fromTab())).toEqual(OK);
    expect(ports.toContent).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: TAB_ID, frameId: 3, documentId: "DOC-3" }),
      { type: "resizeInline", nonce, height: 180 },
    );
  });

  test("reopening a list in the same frame sends no closeInline and drops the old nonce", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const first = await open(c, "login", frame(2, "DOC-2"));
    const second = await open(c, "login", frame(2, "DOC-2"));
    expect(second).not.toBe(first);
    expect(ports.toContent).not.toHaveBeenCalled();
    expect(await c.handle({ type: "inlineContext", nonce: first ?? "" }, fromTab())).toEqual({
      ok: false,
      error: "inline_expired",
    });
    expect(await c.handle({ type: "inlineContext", nonce: second ?? "" }, fromTab())).toMatchObject(
      {
        ok: true,
      },
    );
  });

  test("a request with a forgotten nonce closes that nonce's frame in the sender's tab", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = "A".repeat(22); // a session the worker no longer knows (restart, TTL)
    expect(await c.handle({ type: "inlineClose", nonce }, fromTab())).toEqual({
      ok: false,
      error: "inline_expired",
    });
    expect(ports.toTab).toHaveBeenCalledWith(TAB_ID, { type: "closeInline", nonce });
    ports.toTab.mockClear();
    expect(await c.handle({ type: "inlineContext", nonce })).toMatchObject({ ok: false });
    expect(ports.toTab).not.toHaveBeenCalled();
    expect(ports.toContent).not.toHaveBeenCalled();
  });

  test("the banner keeps its pending submit past 60 s while it is open", async () => {
    const email = await register(env.server);
    const { c, net } = await setup(env, email);
    await c.handleContent({ type: "submitted", username: "late", password: "late-pw-1" }, frame());
    const nonce = await open(c, "save");
    if (!nonce) throw new Error("expected a save session");
    net.skewMs = 61_000; // the tab's pending submit has expired, the banner is still open
    expect(await c.handleContent({ type: "pendingSave" }, frame())).toEqual({
      ok: true,
      pending: false,
    });
    expect(await c.handle({ type: "inlineContext", nonce }, fromTab())).toMatchObject({
      save: { plan: "save", username: "late" },
    });
    expect(await c.handle({ type: "inlineSave", nonce, decision: "confirm" }, fromTab())).toEqual(
      OK,
    );
    expect((await serverItems(env.server, email)).map((i) => i.payload.login.password)).toEqual([
      "late-pw-1",
    ]);
  });

  test("already saved credentials leave no pending submit and no banner", async () => {
    const email = await register(env.server, login("alice", "same-pw"));
    const { c } = await setup(env, email);
    expect(
      await c.handleContent(
        { type: "submitted", username: "ALICE ", password: "same-pw" },
        frame(),
      ),
    ).toEqual(OK);
    expect(await c.handleContent({ type: "pendingSave" }, frame())).toEqual({
      ok: true,
      pending: false,
    });
    expect(await open(c, "save")).toBeNull();
  });

  test("a second confirm while the first is written does not save twice", async () => {
    const email = await register(env.server);
    const { c } = await setup(env, email);
    await c.handleContent({ type: "submitted", username: "dup", password: "dup-pw-1" }, frame());
    const nonce = await open(c, "save");
    if (!nonce) throw new Error("expected a save session");
    const confirm = () => c.handle({ type: "inlineSave", nonce, decision: "confirm" }, fromTab());
    expect(await Promise.all([confirm(), confirm()])).toEqual([OK, OK]);
    expect(await serverItems(env.server, email)).toHaveLength(1);
  });

  test("a newer banner's confirm during an older banner's write saves its own submit", async () => {
    const email = await register(env.server);
    const { c, net } = await setup(env, email);
    let release: () => void = () => {};
    net.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await c.handleContent(
      { type: "submitted", username: "first", password: "first-pw-1" },
      frame(),
    );
    const first = await open(c, "save");
    if (!first) throw new Error("expected a save session");
    const firstConfirm = c.handle(
      { type: "inlineSave", nonce: first, decision: "confirm" },
      fromTab(),
    );
    await vi.waitFor(() => expect(net.held).toBe(1));
    await c.handleContent(
      { type: "submitted", username: "second", password: "second-pw-1" },
      frame(),
    );
    const second = await open(c, "save");
    if (!second) throw new Error("expected a second save session");
    const secondConfirm = c.handle(
      { type: "inlineSave", nonce: second, decision: "confirm" },
      fromTab(),
    );
    net.hold = null;
    release();
    expect(await firstConfirm).toEqual(OK);
    expect(await secondConfirm).toEqual(OK);
    const usernames = (await serverItems(env.server, email)).map((i) => i.payload.login.username);
    expect(usernames.sort()).toEqual(["first", "second"]);
  });

  test("«Использовать» again after a failed fill reuses the tab's draft", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "newPassword");
    if (!nonce) throw new Error("expected a session");
    const use = () =>
      c.handle({ type: "inlineUseGenerated", nonce, password: "Gen-pass-123456" }, fromTab());
    ports.fillGenerated.mockResolvedValueOnce({ ok: false, error: "no_fields" } as never);
    expect(await use()).toEqual({ ok: false, error: "no_fields" });
    expect(await use()).toEqual(OK);
    expect(ports.fillGenerated).toHaveBeenCalledTimes(2);
    expect((await serverItems(env.server, email)).map((i) => i.payload.name)).toEqual([DRAFT_NAME]);
  });

  /** Runs `during` once, synchronously, when the draft lands in the store (before createDraft returns). */
  function onDraftWritten(c: ExtensionController, during: () => void) {
    const store = c.store;
    if (!store) throw new Error("expected a store");
    const unsubscribe = store.subscribe(() => {
      const snapshot = store.getSnapshot();
      if (snapshot.state === "unlocked" && snapshot.items.length > 0) {
        unsubscribe();
        during();
      }
    });
  }

  /** After a re-submit with the generated password, the banner plan shows whether a draft is remembered. */
  async function planAfterSubmit(c: ExtensionController) {
    const { context } = await submitAndConfirm(c, {
      username: "bob",
      password: "Gen-pass-123456",
    });
    return (context as { save: { plan: string } | null }).save?.plan;
  }

  test("a lock while the draft is written leaves the tab memory and the page alone", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "newPassword");
    if (!nonce) throw new Error("expected a session");
    onDraftWritten(c, () => c.store?.lock("manual"));
    expect(
      await c.handle({ type: "inlineUseGenerated", nonce, password: "Gen-pass-123456" }, fromTab()),
    ).toEqual({ ok: false, error: "locked" });
    expect(ports.fillGenerated).not.toHaveBeenCalled();
    expect((await serverItems(env.server, email)).map((i) => i.payload.name)).toEqual([DRAFT_NAME]);
    // no draft was remembered for the tab: the same password is a plain save, not a draft rename
    expect(await c.handle({ type: "unlock", password: PASSWORD })).toEqual(OK);
    expect(await planAfterSubmit(c)).toBe("save");
  });

  test("a list closed while the draft is written gets inline_expired and no fill", async () => {
    const email = await register(env.server);
    const { c, ports } = await setup(env, email);
    const nonce = await open(c, "newPassword");
    if (!nonce) throw new Error("expected a session");
    onDraftWritten(c, () => {
      void c.handle({ type: "inlineClose", nonce }, fromTab());
    });
    expect(
      await c.handle({ type: "inlineUseGenerated", nonce, password: "Gen-pass-123456" }, fromTab()),
    ).toEqual({ ok: false, error: "inline_expired" });
    expect(ports.fillGenerated).not.toHaveBeenCalled();
    expect(await planAfterSubmit(c)).toBe("save");
  });

  test("a fill reported after a lock is not remembered for the code field", async () => {
    const withTotp = (name: string): ItemPayload => ({
      schemaVersion: 1,
      type: "login",
      name,
      favorite: false,
      passwordHistory: [],
      login: {
        username: name.toLowerCase(),
        password: "pw",
        totp: "JBSWY3DPEHPK3PXP",
        uris: [{ uri: ORIGIN, match: "domain" }],
      },
    });
    const email = await register(env.server, withTotp("Alpha"), withTotp("Beta"));
    const { c } = await setup(env, email);
    const names = async () => {
      const nonce = await open(c, "otp");
      const context = (await c.handle(
        { type: "inlineContext", nonce: nonce ?? "" },
        fromTab(),
      )) as {
        codes: { id: string; name: string }[];
      };
      return context.codes;
    };
    const beta = (await names()).find((r) => r.name === "Beta")?.id ?? "";
    expect(await c.handle({ type: "lock" })).toEqual(OK);
    c.onFilled(TAB_ID, beta);
    expect(await c.handle({ type: "unlock", password: PASSWORD })).toEqual(OK);
    expect((await names()).map((r) => r.name)).toEqual(["Alpha", "Beta"]);
    c.onFilled(TAB_ID, beta);
    expect((await names()).map((r) => r.name)).toEqual(["Beta", "Alpha"]);
  });
});
