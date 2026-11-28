import { describe, expect, it } from "vitest";
import { createInputGeneration } from "../src/lib/input-generation";

describe("createInputGeneration", () => {
  it("changes on the same call where an input changes and is stable for repeats", () => {
    const g = createInputGeneration();
    const first = g.at("weak", "a@b");
    expect(g.at("weak", "a@b")).toBe(first);
    const second = g.at("Str0ng-pass", "a@b");
    expect(second).not.toBe(first);
    expect(g.at("Str0ng-pass", "a@b")).toBe(second);
    expect(g.at("Str0ng-pass", "other")).not.toBe(second);
  });

  it("changes when switching back to an earlier value", () => {
    const g = createInputGeneration();
    const a = g.at("weak");
    g.at("strong");
    expect(g.at("weak")).not.toBe(a);
  });
});
