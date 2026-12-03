import type { VaultItem } from "@pm/client";
import { expect, test } from "vitest";
import { unexportableCount } from "../src/features/transfer/unexportable";

const meta = (id: string, deletedAt: string | null) => ({
  id,
  type: "login" as const,
  folderId: null,
  revision: 1,
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
  deletedAt,
});

test("counts live records that cannot be decrypted, not trashed ones or readable ones", () => {
  const items = [
    { ...meta("a", null), status: "corrupt" },
    { ...meta("b", "2026-12-01T00:00:00.000Z"), status: "corrupt" },
    { ...meta("c", null), status: "ok", payload: {} },
  ] as VaultItem[];
  expect(unexportableCount(items)).toBe(1);
  expect(unexportableCount([])).toBe(0);
});
