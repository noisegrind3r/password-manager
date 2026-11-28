import { describe, expect, test } from "vitest";
import { exportFileName } from "../src/features/transfer/download";

describe("exportFileName", () => {
  test("uses the local calendar date", () => {
    const now = new Date(2026, 10, 28, 23, 30); // 28 Nov, 23:30 local time
    expect(exportFileName("encrypted", now)).toBe("pm-export-2026-11-28.json");
    expect(exportFileName("csv", now)).toBe("pm-export-plain-2026-11-28.csv");
    expect(exportFileName("json", now)).toBe("pm-export-plain-2026-11-28.json");
  });
});
