import type { ItemPayload } from "@pm/vault";
import { describe, expect, test, vi } from "vitest";
import { chooseFrame, createFiller, type FillerApi } from "../src/background/fill";

const report = (frameId: number, origin: string, hasPassword = true, hasUsername = true) => ({
  frameId,
  origin,
  pathname: "/",
  hasUsername,
  hasPassword,
});
const uri = { uri: "https://login.a.localhost", match: "domain" as const };

describe("chooseFrame", () => {
  test("never picks a cross-origin frame, even when it is the only one with fields", () => {
    expect(
      chooseFrame(
        [
          report(0, "https://login.a.localhost", false, false),
          report(7, "https://other.b.localhost"),
        ],
        uri,
      ),
    ).toEqual({ error: "origin_mismatch" });
  });
  test("reports no_fields when no frame has fields", () => {
    expect(chooseFrame([report(0, "https://login.a.localhost", false, false)], uri)).toEqual({
      error: "no_fields",
    });
  });
  test("prefers an accepted frame with a password, then the top frame", () => {
    expect(
      chooseFrame(
        [report(0, "https://login.a.localhost", false, true), report(3, "https://sso.a.localhost")],
        uri,
      ),
    ).toEqual({ frameId: 3, expected: { origin: "https://sso.a.localhost", pathname: null } });
    expect(
      chooseFrame(
        [report(5, "https://x.a.localhost"), report(0, "https://login.a.localhost")],
        uri,
      ),
    ).toEqual({ frameId: 0, expected: { origin: "https://login.a.localhost", pathname: null } });
  });
  test("refuses an http frame for an https record and pins the path for exact", () => {
    expect(chooseFrame([report(0, "http://login.a.localhost")], uri)).toEqual({
      error: "origin_mismatch",
    });
    expect(
      chooseFrame([report(0, "https://login.a.localhost")], {
        uri: "https://login.a.localhost/signin",
        match: "exact",
      }),
    ).toEqual({
      frameId: 0,
      expected: { origin: "https://login.a.localhost", pathname: "/signin" },
    });
  });
});

describe("createFiller.fill", () => {
  const creds = {
    username: "alice",
    password: "pw",
    totp: "JBSWY3DPEHPK3PXP",
    uris: [{ uri: "https://login.a.localhost", match: "domain" as const }],
  };
  const payload = {
    schemaVersion: 1,
    type: "login",
    name: "Mail",
    favorite: false,
    login: { ...creds, uris: creds.uris },
    passwordHistory: [],
  } as unknown as ItemPayload;

  function setup(scripts: (call: number, injection: Record<string, unknown>) => unknown) {
    let call = 0;
    const injections: Record<string, unknown>[] = [];
    const copy = vi.fn(async (_text: string) => {});
    const onFilled = vi.fn((_tabId: number, _itemId: string) => {});
    const filler = createFiller({
      chrome: {
        tabs: {
          get: async () => ({ url: "https://login.a.localhost/signin" }),
          query: async () => [],
        },
        scripting: {
          executeScript: async (injection: Record<string, unknown>) => {
            injections.push(injection);
            return scripts(call++, injection) as never;
          },
        },
        action: { openPopup: async () => {} },
      } as unknown as FillerApi,
      controller: {
        credentials: (id) => (id === "1" ? creds : null),
        items: () => [{ id: "1", payload }],
        store: null,
      },
      copy,
      now: () => Date.parse("2026-06-01T12:00:00Z"),
      preferredUsername: () => null,
      onFilled,
    });
    return { filler, injections, copy, onFilled };
  }

  test("injects, scouts, fills only the chosen frame and copies the TOTP code", async () => {
    const { filler, injections, copy } = setup((call) => {
      if (call === 0) return [];
      if (call === 1) {
        return [
          {
            frameId: 0,
            result: {
              origin: "https://login.a.localhost",
              pathname: "/signin",
              hasUsername: true,
              hasPassword: true,
            },
          },
          {
            frameId: 9,
            result: {
              origin: "https://evil.example",
              pathname: "/",
              hasUsername: true,
              hasPassword: true,
            },
          },
          { frameId: 4, result: { garbage: true } },
        ];
      }
      return [{ frameId: 0, result: { filled: ["username", "password"] } }];
    });
    expect(await filler.fill("1", 5)).toEqual({
      ok: true,
      filled: ["username", "password"],
      totpCopied: true,
    });
    expect(injections[0]).toMatchObject({ files: ["page.js"], target: { allFrames: true } });
    expect(injections[0]).not.toHaveProperty("world");
    expect(injections[2]).toMatchObject({ target: { tabId: 5, frameIds: [0] } });
    expect(injections[2]?.args).toEqual([
      { origin: "https://login.a.localhost", pathname: null },
      { username: "alice", password: "pw" },
    ]);
    expect(copy).toHaveBeenCalledWith(expect.stringMatching(/^\d{6}$/));
  });

  test("the insert pins the document and never uses allFrames", async () => {
    const { filler, injections } = setup((call) => {
      if (call === 0) return [];
      if (call === 1) {
        return [
          {
            frameId: 0,
            documentId: "DOC1",
            result: {
              origin: "https://login.a.localhost",
              pathname: "/",
              hasUsername: true,
              hasPassword: true,
            },
          },
        ];
      }
      return [{ frameId: 0, result: { filled: ["password"] } }];
    });
    await filler.fill("1", 5);
    expect(injections[2]?.target).toEqual({ tabId: 5, documentIds: ["DOC1"] });
    expect(injections[2]?.target).not.toHaveProperty("allFrames");
  });

  test("answers not_fillable when injection is refused, not_found for unknown ids", async () => {
    const refused = setup(() => {
      throw new Error("Cannot access a chrome:// URL");
    });
    expect(await refused.filler.fill("1", 5)).toEqual({ ok: false, error: "not_fillable" });
    expect(await refused.filler.fill("zzz", 5)).toEqual({ ok: false, error: "not_found" });
  });
});

describe("createFiller manual fill and hotkey", () => {
  const login = (id: string, name: string, uri: string, match = "domain", username = "u") => ({
    id,
    payload: {
      schemaVersion: 1,
      type: "login",
      name,
      favorite: false,
      login: { username, password: "p", totp: "", uris: [{ uri, match }] },
      passwordHistory: [],
    } as unknown as ItemPayload,
  });

  function build(opts: {
    unlocked: boolean;
    items: { id: string; payload: ItemPayload }[];
    tabUrl: string;
    fields?: boolean;
    preferred?: string;
  }) {
    const openPopup = vi.fn(async () => {});
    const executeScript = vi.fn(async (inj: Record<string, unknown>) => {
      if ("files" in inj) return [];
      if ("args" in inj) return [{ frameId: 0, result: { filled: ["password"] } }];
      const origin = new URL(opts.tabUrl).origin;
      return [
        {
          frameId: 0,
          result: {
            origin,
            pathname: "/",
            hasUsername: opts.fields !== false,
            hasPassword: opts.fields !== false,
          },
        },
      ];
    });
    const filler = createFiller({
      chrome: {
        tabs: {
          get: async () => ({ url: opts.tabUrl }),
          query: async () => [{ id: 3, url: opts.tabUrl }],
        },
        scripting: { executeScript },
        action: { openPopup },
      } as unknown as FillerApi,
      controller: {
        credentials: (id) => {
          const p = opts.items.find((i) => i.id === id)?.payload;
          if (p?.type !== "login") return null;
          return {
            username: p.login.username ?? null,
            password: "p",
            totp: null,
            uris: p.login.uris,
          };
        },
        items: () => opts.items,
        store: { getSnapshot: () => ({ state: opts.unlocked ? "unlocked" : "locked" }) },
      },
      copy: async () => {},
      now: () => 0,
      preferredUsername: () => opts.preferred ?? null,
      onFilled: () => {},
    });
    return { filler, openPopup, executeScript };
  }

  test("the hotkey opens the popup when locked", async () => {
    const t = build({
      unlocked: false,
      items: [login("1", "A", "https://a.test")],
      tabUrl: "https://a.test/",
    });
    await t.filler.fillActiveTab();
    expect(t.openPopup).toHaveBeenCalledOnce();
    expect(t.executeScript).not.toHaveBeenCalled();
  });
  test("the hotkey opens the popup when the fill fails", async () => {
    const t = build({
      unlocked: true,
      items: [login("1", "A", "https://a.test")],
      tabUrl: "https://a.test/",
      fields: false,
    });
    await t.filler.fillActiveTab();
    expect(t.openPopup).toHaveBeenCalledOnce();
  });
  test("the hotkey fills a single match and opens the popup for several", async () => {
    const one = build({
      unlocked: true,
      items: [login("1", "A", "https://a.test")],
      tabUrl: "https://a.test/",
    });
    await one.filler.fillActiveTab();
    expect(one.openPopup).not.toHaveBeenCalled();
    expect(one.executeScript).toHaveBeenCalled();
    const many = build({
      unlocked: true,
      items: [login("1", "A", "https://a.test"), login("2", "B", "https://a.test")],
      tabUrl: "https://a.test/",
    });
    await many.filler.fillActiveTab();
    expect(many.openPopup).toHaveBeenCalledOnce();
    expect(many.executeScript).not.toHaveBeenCalled();
  });
  test("a manual fill of another site's record falls back to its own URI and is refused there", async () => {
    const other = build({
      unlocked: true,
      items: [login("1", "A", "https://a.test")],
      tabUrl: "https://b.test/",
    });
    expect(await other.filler.fill("1", 3)).toEqual({ ok: false, error: "origin_mismatch" });
    const never = build({
      unlocked: true,
      items: [login("1", "A", "https://a.test", "never")],
      tabUrl: "https://a.test/",
    });
    expect(await never.filler.fill("1", 3)).toEqual({ ok: false, error: "origin_mismatch" });
  });
  test("the hotkey fills the record with the first-step username among several", async () => {
    const t = build({
      unlocked: true,
      items: [
        login("1", "A", "https://a.test", "domain", "alice"),
        login("2", "B", "https://a.test", "domain", "Bob"),
      ],
      tabUrl: "https://a.test/",
      preferred: "bob",
    });
    await t.filler.fillActiveTab();
    expect(t.openPopup).not.toHaveBeenCalled();
    const insert = t.executeScript.mock.calls.find(([inj]) => "args" in inj)?.[0];
    expect(insert?.args).toEqual([expect.anything(), { username: "Bob", password: "p" }]);
  });
});

describe("fill pinned to a document, generated passwords and codes", () => {
  const ORIGIN = "https://login.a.localhost";
  const creds = {
    username: "alice",
    password: "pw",
    totp: "JBSWY3DPEHPK3PXP",
    uris: [{ uri: ORIGIN, match: "domain" as const }],
  };
  const payload = {
    schemaVersion: 1,
    type: "login",
    name: "Mail",
    favorite: false,
    login: creds,
    passwordHistory: [],
  } as unknown as ItemPayload;
  const session = (documentId: string, origin: string) => ({
    documentId,
    origin,
    url: `${origin}/2fa`,
  });
  const scoutResult = (
    frameId: number,
    documentId: string,
    origin = ORIGIN,
    hasPassword = true,
  ) => ({
    frameId,
    documentId,
    result: { origin, pathname: "/", hasUsername: true, hasPassword },
  });

  function setup(opts: { scouted?: unknown[]; insert?: unknown; creds?: typeof creds }) {
    const record = opts.creds ?? creds;
    const item = { ...payload, login: record } as unknown as ItemPayload;
    const injections: Record<string, unknown>[] = [];
    const onFilled = vi.fn((_tabId: number, _itemId: string) => {});
    const executeScript = vi.fn(async (inj: Record<string, unknown>) => {
      injections.push(inj);
      if ("files" in inj) return [];
      if ("args" in inj) return [{ frameId: 0, result: opts.insert }];
      return opts.scouted ?? [];
    });
    const filler = createFiller({
      chrome: {
        tabs: { get: async () => ({ url: `${ORIGIN}/signin` }), query: async () => [] },
        scripting: { executeScript },
        action: { openPopup: async () => {} },
      } as unknown as FillerApi,
      controller: {
        credentials: (id) => (id === "1" ? record : null),
        items: () => [{ id: "1", payload: item }],
        store: null,
      },
      copy: async () => {},
      now: () => Date.parse("2026-06-01T12:00:00Z"),
      preferredUsername: () => null,
      onFilled,
    });
    const inserts = () => injections.filter((i) => "args" in i);
    return { filler, injections, inserts, onFilled };
  }

  test("with a target, a better frame in another document is ignored", async () => {
    const t = setup({
      scouted: [scoutResult(0, "TOP"), scoutResult(4, "SESSION", ORIGIN, false)],
      insert: { filled: ["username"] },
    });
    expect(await t.filler.fill("1", 5, { documentId: "SESSION", url: `${ORIGIN}/` })).toMatchObject(
      { ok: true },
    );
    expect(t.inserts()[0]?.target).toEqual({ tabId: 5, documentIds: ["SESSION"] });
    expect(t.onFilled).toHaveBeenCalledWith(5, "1");
  });

  test("a target document without fields is no_fields", async () => {
    const noFields = setup({
      scouted: [
        scoutResult(0, "TOP"),
        {
          frameId: 4,
          documentId: "SESSION",
          result: { origin: ORIGIN, pathname: "/", hasUsername: false, hasPassword: false },
        },
      ],
    });
    expect(await noFields.filler.fill("1", 5, { documentId: "SESSION", url: ORIGIN })).toEqual({
      ok: false,
      error: "no_fields",
    });
    expect(noFields.inserts()).toEqual([]);
  });

  test("a stale session document never receives the fill (OLD vs NEW)", async () => {
    const t = setup({ scouted: [scoutResult(0, "NEW")], insert: { filled: ["password"] } });
    expect(await t.filler.fill("1", 5, { documentId: "OLD", url: ORIGIN })).toEqual({
      ok: false,
      error: "no_fields",
    });
    expect(t.inserts()).toEqual([]);
    expect(t.onFilled).not.toHaveBeenCalled();
  });

  test("onFilled is not called after a failed insert", async () => {
    const t = setup({ scouted: [scoutResult(0, "D")], insert: { filled: [] } });
    expect(await t.filler.fill("1", 5)).toEqual({ ok: false, error: "no_fields" });
    expect(t.onFilled).not.toHaveBeenCalled();
  });

  test("fillGenerated injects into the session document only", async () => {
    const t = setup({ insert: { filled: 2 } });
    expect(await t.filler.fillGenerated(5, "D", ORIGIN, "Gen-pass-1")).toEqual({ ok: true });
    expect(t.injections[0]).toMatchObject({
      files: ["page.js"],
      target: { tabId: 5, documentIds: ["D"] },
    });
    expect(t.inserts()[0]?.target).toEqual({ tabId: 5, documentIds: ["D"] });
    expect(t.inserts()[0]?.args).toEqual([{ origin: ORIGIN }, "Gen-pass-1"]);
    const none = setup({ insert: { filled: 0 } });
    expect(await none.filler.fillGenerated(5, "D", ORIGIN, "x")).toEqual({
      ok: false,
      error: "no_fields",
    });
  });

  test("fillOtp inserts the current code into the session document", async () => {
    const t = setup({ insert: { filled: true } });
    expect(await t.filler.fillOtp("1", 5, session("D", ORIGIN))).toEqual({ ok: true });
    expect(t.inserts()[0]?.target).toEqual({ tabId: 5, documentIds: ["D"] });
    expect(t.inserts()[0]?.args).toEqual([{ origin: ORIGIN }, expect.stringMatching(/^\d{6}$/)]);
    const none = setup({ insert: { filled: false } });
    expect(await none.filler.fillOtp("1", 5, session("D", ORIGIN))).toEqual({
      ok: false,
      error: "no_fields",
    });
  });

  test("fillOtp refuses a frame of another origin and never injects the code", async () => {
    const t = setup({ insert: { filled: true } });
    expect(await t.filler.fillOtp("1", 5, session("D", "https://evil.example"))).toEqual({
      ok: false,
      error: "origin_mismatch",
    });
    expect(t.injections).toEqual([]);
  });

  test("a session frame's own URL, not the tab's, picks the record's URI", async () => {
    // the tab shows a.localhost/top; the session frame is the SSO page of another host
    const SSO = "https://sso.b.localhost";
    const twoUris = {
      ...creds,
      uris: [
        { uri: "https://login.a.localhost/signin", match: "exact" as const },
        { uri: SSO, match: "host" as const },
      ],
    } as unknown as typeof creds;
    const filled = setup({
      creds: twoUris,
      scouted: [scoutResult(4, "SSO-DOC", SSO)],
      insert: { filled: ["password"] },
    });
    expect(
      await filled.filler.fill("1", 5, { documentId: "SSO-DOC", url: `${SSO}/login` }),
    ).toMatchObject({ ok: true });
    expect(filled.inserts()[0]?.args).toEqual([
      { origin: SSO, pathname: null },
      { username: "alice", password: "pw" },
    ]);
    const code = setup({ creds: twoUris, insert: { filled: true } });
    expect(
      await code.filler.fillOtp("1", 5, { documentId: "SSO-DOC", origin: SSO, url: `${SSO}/2fa` }),
    ).toEqual({ ok: true });
  });
});
