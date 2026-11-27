import { Id } from "@pm/api";
import { initCrypto } from "@pm/crypto";
import { beforeAll, expect, test } from "vitest";
import { uuidv7 } from "../src/index";

beforeAll(initCrypto);

test("uuidv7 produces RFC 9562 version-7 ids accepted by the API schema", () => {
  const id = uuidv7();
  expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(Id.safeParse(id).success).toBe(true);
});

test("uuidv7 sorts by creation time", () => {
  expect(uuidv7(1_000) < uuidv7(2_000)).toBe(true);
});
