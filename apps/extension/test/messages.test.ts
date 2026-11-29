import { describe, expect, test } from "vitest";
import { isTrustedSender, Request } from "../src/shared/messages";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${EXT_ID}/`;

describe("isTrustedSender", () => {
  test("accepts the extension's own pages, also when opened in a tab", () => {
    expect(isTrustedSender({ id: EXT_ID, url: `${ORIGIN}popup.html` }, EXT_ID, ORIGIN)).toBe(true);
    expect(isTrustedSender({ id: EXT_ID, url: `${ORIGIN}popup.html?tab=3` }, EXT_ID, ORIGIN)).toBe(
      true,
    );
  });
  test("rejects content contexts, other extensions and missing urls", () => {
    expect(isTrustedSender({ id: EXT_ID, url: "https://evil.example/" }, EXT_ID, ORIGIN)).toBe(
      false,
    );
    expect(isTrustedSender({ id: "other", url: `${ORIGIN}popup.html` }, EXT_ID, ORIGIN)).toBe(
      false,
    );
    expect(isTrustedSender({ id: EXT_ID }, EXT_ID, ORIGIN)).toBe(false);
    expect(
      isTrustedSender(
        { id: EXT_ID, url: `chrome-extension://${EXT_ID}x/popup.html` },
        EXT_ID,
        ORIGIN,
      ),
    ).toBe(false);
  });

  test("an origin given without a trailing slash still rejects lookalike ids", () => {
    const bare = `chrome-extension://${EXT_ID}`;
    expect(isTrustedSender({ id: EXT_ID, url: `${ORIGIN}popup.html` }, EXT_ID, bare)).toBe(true);
    expect(
      isTrustedSender(
        { id: EXT_ID, url: `chrome-extension://${EXT_ID}x/popup.html` },
        EXT_ID,
        bare,
      ),
    ).toBe(false);
  });
});

describe("Request", () => {
  test("accepts known messages and rejects unknown or malformed ones", () => {
    expect(Request.safeParse({ type: "fill", id: "a", tabId: 3 }).success).toBe(true);
    expect(Request.safeParse({ type: "fill", id: "a" }).success).toBe(false);
    expect(Request.safeParse({ type: "twoFactor", method: "webauthn", code: "1" }).success).toBe(
      false,
    );
    expect(Request.safeParse({ type: "dump" }).success).toBe(false);
    expect(Request.safeParse("reveal").success).toBe(false);
  });
});

describe("inline requests", () => {
  test("nonce must be 22 base64url characters", () => {
    expect(Request.safeParse({ type: "inlineFill", nonce: "a".repeat(21), id: "x" }).success).toBe(
      false,
    );
    expect(
      Request.safeParse({ type: "inlineFill", nonce: `${"aB3_-".repeat(4)}ab`, id: "x" }).success,
    ).toBe(true);
  });
});
