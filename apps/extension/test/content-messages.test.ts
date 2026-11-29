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
    ["about:blank with a null origin", { ...ok, url: "about:blank", origin: "null" }],
    ["about:blank without an origin", { ...ok, url: "about:blank" }],
    ["about:srcdoc with a null origin", { ...ok, url: "about:srcdoc", origin: "null" }],
    ["about:srcdoc without an origin", { ...ok, url: "about:srcdoc" }],
    ["about:blank with a file origin", { ...ok, url: "about:blank", origin: "file://" }],
    [
      "about:blank with the extension origin",
      { ...ok, url: "about:blank", origin: `chrome-extension://${ext}` },
    ],
    ["another about: page", { ...ok, url: "about:settings", origin: "https://a.site.com" }],
  ])("rejects %s", (_, sender) => {
    expect(contentSender(sender as chrome.runtime.MessageSender, ext, origin)).toBeNull();
  });
  test.each(["about:blank", "about:srcdoc"])(
    "an %s frame is accepted under its inherited http(s) origin",
    (url) => {
      expect(contentSender({ ...ok, url, origin: "https://a.site.com" }, ext, origin)).toEqual({
        tabId: 7,
        frameId: 0,
        documentId: "D1",
        url: "https://a.site.com/",
        origin: "https://a.site.com",
      });
    },
  );
});

describe("ContentRequest", () => {
  test("submitted rejects an empty or oversized password", () => {
    expect(ContentRequest.safeParse({ type: "submitted", password: "" }).success).toBe(false);
    expect(
      ContentRequest.safeParse({ type: "submitted", password: "x".repeat(1001) }).success,
    ).toBe(false);
  });
});
