import { describe, expect, it } from "vitest";
import { createLatest, strengthKey } from "../src/lib/latest";

describe("createLatest", () => {
  it("only the most recent attempt is current", () => {
    const latest = createLatest();
    const first = latest.begin();
    expect(first()).toBe(true);
    const second = latest.begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });
});

describe("strengthKey", () => {
  it("differs when the password or the user inputs differ", () => {
    expect(strengthKey("a", ["x"])).not.toBe(strengthKey("a", ["y"]));
    expect(strengthKey("a", ["x"])).not.toBe(strengthKey("b", ["x"]));
    expect(strengthKey("a", ["x", "y"])).not.toBe(strengthKey("a", ["x\ny"]));
    expect(strengthKey("a", ["x"])).toBe(strengthKey("a", ["x"]));
  });
});
