import { describe, expect, test } from "vitest";
import { ContentRequest, contentSender } from "../src/shared/content-messages";

const ext = "abcdefghijklmnopabcdefghijklmnop";
const origin = `chrome-extension://${ext}/`;
const ok = {
  id: ext,
  tab: { id: 7 } as chrome.tabs.Tab,
  frameId: 0,
  documentId: "D1",
  url: "https://a.site.com/x",
};

describe("contentSender", () => {
  test("a content script on a web page is accepted", () => {
    expect(contentSender(ok, ext, origin)).toEqual({
      tabId: 7,
      frameId: 0,
      documentId: "D1",
      url: "https://a.site.com/x",
      origin: "https://a.site.com",
    });
  });
  test.each([
    ["other extension", { ...ok, id: "x" }],
    ["no tab", { ...ok, tab: undefined }],
    ["no frameId", { ...ok, frameId: undefined }],
    ["no documentId", { ...ok, documentId: undefined }],
    ["extension page", { ...ok, url: `${origin}inline.html` }],
    ["file url", { ...ok, url: "file:///c:/x.html" }],
  ])("rejects %s", (_, sender) => {
    expect(contentSender(sender as chrome.runtime.MessageSender, ext, origin)).toBeNull();
  });
});

describe("ContentRequest", () => {
  test("submitted rejects an empty or oversized password", () => {
    expect(ContentRequest.safeParse({ type: "submitted", password: "" }).success).toBe(false);
    expect(
      ContentRequest.safeParse({ type: "submitted", password: "x".repeat(1001) }).success,
    ).toBe(false);
  });
});
