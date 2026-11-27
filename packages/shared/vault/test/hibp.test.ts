import { expect, test, vi } from "vitest";
import { hibpCount } from "../src/index";

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
const SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

function mockFetch(body: string, status = 200) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) => new Response(body, { status }),
  );
}

test("sends only the 5-character prefix with padding and returns the count", async () => {
  const fetchFn = mockFetch(
    `0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${SUFFIX}:9545824\r\nFFFFF000000000000000000000000000000:0`,
  );
  expect(await hibpCount("password", fetchFn)).toBe(9545824);
  const [url, init] = fetchFn.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://api.pwnedpasswords.com/range/5BAA6");
  expect(new Headers(init?.headers).get("Add-Padding")).toBe("true");
  expect(String(url)).not.toContain(SUFFIX);
});

test("returns 0 when the suffix is absent or only present as padding", async () => {
  expect(await hibpCount("password", mockFetch("0018A45C4D1DEF81644B54AB7F969B88D65:3"))).toBe(0);
  expect(await hibpCount("password", mockFetch(`${SUFFIX}:0`))).toBe(0);
});

test("throws when the service answers with an error", async () => {
  await expect(hibpCount("password", mockFetch("", 503))).rejects.toThrow(/503/);
});
