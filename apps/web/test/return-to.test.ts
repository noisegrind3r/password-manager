import { expect, test } from "vitest";
import { safeReturnTo } from "../src/lib/return-to";

test("accepts only same-origin absolute paths", () => {
  expect(safeReturnTo("/settings/devices")).toBe("/settings/devices");
  expect(safeReturnTo("/vault?item=abc")).toBe("/vault?item=abc");
  expect(safeReturnTo("//evil.example")).toBeNull();
  expect(safeReturnTo("https://evil.example")).toBeNull();
  expect(safeReturnTo("/\\evil.example")).toBeNull();
  expect(safeReturnTo("/\t/evil.example")).toBeNull();
  expect(safeReturnTo("vault")).toBeNull();
  expect(safeReturnTo(null)).toBeNull();
  expect(safeReturnTo("/unlock")).toBeNull();
  expect(safeReturnTo("/login")).toBeNull();
});
