import { describe, expect, it } from "vitest";
import { createLatest } from "../src/lib/latest";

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
