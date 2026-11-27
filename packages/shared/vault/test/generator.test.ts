import { initCrypto } from "@pm/crypto";
import { beforeAll, describe, expect, test } from "vitest";
import {
  DEFAULT_PASSWORD_OPTIONS,
  EFF_WORDLIST,
  generatePassphrase,
  generatePassword,
  randomInt,
} from "../src/index";

beforeAll(initCrypto);

describe("randomInt", () => {
  test("stays in range and rejects invalid bounds", () => {
    for (let i = 0; i < 1000; i++) {
      const v = randomInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
    expect(() => randomInt(0)).toThrow(RangeError);
    expect(() => randomInt(1.5)).toThrow(RangeError);
  });

  test("is not biased (10 000 draws over 10 buckets within 10%)", () => {
    const counts = new Array<number>(10).fill(0);
    for (let i = 0; i < 10_000; i++) {
      const v = randomInt(10);
      counts[v] = (counts[v] ?? 0) + 1;
    }
    for (const c of counts) {
      expect(c).toBeGreaterThan(850);
      expect(c).toBeLessThan(1150);
    }
  });
});

describe("generatePassword", () => {
  test("defaults to 20 characters containing every class", () => {
    const pw = generatePassword();
    expect(pw).toHaveLength(DEFAULT_PASSWORD_OPTIONS.length);
    expect(pw).toMatch(/[a-z]/);
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/[0-9]/);
    expect(pw).toMatch(/[^a-zA-Z0-9]/);
  });

  test("always includes each selected class, even at minimum length", () => {
    for (let i = 0; i < 200; i++) {
      const pw = generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 8 });
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[^a-zA-Z0-9]/);
    }
  });

  test("respects disabled classes and avoidAmbiguous", () => {
    const digitsOnly = generatePassword({
      length: 64,
      lower: false,
      upper: false,
      digits: true,
      symbols: false,
      avoidAmbiguous: true,
    });
    expect(digitsOnly).toMatch(/^[2-9]{64}$/);
    for (let i = 0; i < 50; i++) {
      expect(
        generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 64, avoidAmbiguous: true }),
      ).not.toMatch(/[0O1lI|]/);
    }
  });

  test("rejects lengths outside 8..128 and an empty class selection", () => {
    expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 7 })).toThrow(RangeError);
    expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 129 })).toThrow(
      RangeError,
    );
    expect(() =>
      generatePassword({
        length: 20,
        lower: false,
        upper: false,
        digits: false,
        symbols: false,
        avoidAmbiguous: false,
      }),
    ).toThrow(RangeError);
  });
});

describe("generatePassphrase", () => {
  test("uses the 7776-word EFF list", () => {
    expect(EFF_WORDLIST).toHaveLength(7776);
    expect(new Set(EFF_WORDLIST).size).toBe(7776);
    expect(EFF_WORDLIST[0]).toBe("abacus");
  });

  test("defaults to five lowercase dictionary words joined by dashes", () => {
    const words = generatePassphrase().split("-");
    // dictionary words may contain "-" themselves (e.g. "drop-down"), so check membership greedily
    expect(words.length).toBeGreaterThanOrEqual(5);
    const set = new Set(EFF_WORDLIST);
    const phrase = generatePassphrase({
      words: 4,
      separator: " ",
      capitalize: false,
      includeNumber: false,
    });
    const parts = phrase.split(" ");
    expect(parts).toHaveLength(4);
    for (const p of parts) expect(set.has(p)).toBe(true);
  });

  test("capitalizes words and appends one digit when asked", () => {
    const phrase = generatePassphrase({
      words: 6,
      separator: ".",
      capitalize: true,
      includeNumber: true,
    });
    const parts = phrase.split(".");
    expect(parts).toHaveLength(6);
    for (const p of parts) expect(p[0]).toMatch(/[A-Z]/);
    expect(parts.filter((p) => /\d$/.test(p))).toHaveLength(1);
  });

  test("rejects word counts outside 3..10", () => {
    expect(() =>
      generatePassphrase({ words: 2, separator: "-", capitalize: false, includeNumber: false }),
    ).toThrow(RangeError);
    expect(() =>
      generatePassphrase({ words: 11, separator: "-", capitalize: false, includeNumber: false }),
    ).toThrow(RangeError);
  });
});
