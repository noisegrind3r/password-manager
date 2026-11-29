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
    });
    return { filler, injections, copy };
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

  test("answers not_fillable when injection is refused, not_found for unknown ids", async () => {
    const refused = setup(() => {
      throw new Error("Cannot access a chrome:// URL");
    });
    expect(await refused.filler.fill("1", 5)).toEqual({ ok: false, error: "not_fillable" });
    expect(await refused.filler.fill("zzz", 5)).toEqual({ ok: false, error: "not_found" });
  });
});
