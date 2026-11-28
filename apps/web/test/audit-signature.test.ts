import type { VaultItem } from "@pm/client";
import { expect, test } from "vitest";
import { auditSignature } from "../src/features/audit/audit-signature";

const item = (id: string, revision: number, deletedAt: string | null = null) =>
  ({ id, revision, deletedAt, status: "ok" }) as unknown as VaultItem;

test("same content in a new array gives the same signature", () => {
  const a = [item("a", 1), item("b", 2)];
  const b = [item("b", 2), item("a", 1)];
  expect(auditSignature(b)).toBe(auditSignature(a));
});

test("a revision change changes the signature", () => {
  expect(auditSignature([item("a", 2)])).not.toBe(auditSignature([item("a", 1)]));
});

test("trashing an item changes the signature", () => {
  expect(auditSignature([item("a", 1, "2026-01-01T00:00:00Z")])).not.toBe(
    auditSignature([item("a", 1)]),
  );
});
