import { describe, expect, test } from "vitest";
import { planImport } from "../src/index";

const note = (name: string) => ({
  schemaVersion: 1 as const,
  type: "note" as const,
  name,
  favorite: false,
});

describe("planImport", () => {
  test("reuses folders by exact name, creates each missing folder once, fixes ids", () => {
    const entries = [
      { payload: note("a"), folderName: "Work", line: 2 },
      { payload: note("b"), folderName: "New", line: 3 },
      { payload: note("c"), folderName: "New", line: 4 },
      { payload: note("d"), folderName: null, line: 5 },
      { payload: note("e"), folderName: "work", line: 6 }, // case differs: a different folder
    ];
    const plan = planImport(entries, [{ id: "existing-work", name: "Work" }], Date.now());
    expect(plan.folders.map((f) => f.name)).toEqual(["New", "work"]);
    const newId = plan.folders[0]?.id;
    expect(plan.items.map((i) => i.folderId)).toEqual([
      "existing-work",
      newId,
      newId,
      null,
      plan.folders[1]?.id,
    ]);
    expect(new Set(plan.items.map((i) => i.id)).size).toBe(5);
  });
});
