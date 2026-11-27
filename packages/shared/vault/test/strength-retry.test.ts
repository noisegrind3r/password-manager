import { describe, expect, test, vi } from "vitest";

let constructions = 0;

vi.mock("@zxcvbn-ts/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@zxcvbn-ts/core")>();
  class FlakyFactory extends actual.ZxcvbnFactory {
    constructor(...args: ConstructorParameters<typeof actual.ZxcvbnFactory>) {
      constructions += 1;
      if (constructions === 1) throw new Error("dictionaries failed to load");
      super(...args);
    }
  }
  return { ...actual, ZxcvbnFactory: FlakyFactory };
});

const { passwordStrength } = await import("../src/index");

describe("passwordStrength loading", () => {
  test("a failed load is not cached; the next call retries", async () => {
    await expect(passwordStrength("password")).rejects.toThrow("dictionaries failed to load");
    await expect(passwordStrength("password")).resolves.toBe(0);
    expect(constructions).toBe(2);
  });
});
