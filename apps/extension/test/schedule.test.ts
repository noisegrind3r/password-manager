import { describe, expect, test, vi } from "vitest";
import { createSchedule } from "../src/background/schedule";

function fakeChrome() {
  return {
    idle: { setDetectionInterval: vi.fn() },
    alarms: { create: vi.fn(async () => {}), clear: vi.fn(async () => true) },
  };
}

describe("createSchedule", () => {
  test("unlocking sets idle detection (at least 15 s) and the 5-minute sync alarm", () => {
    const api = fakeChrome();
    const onUnlockedChange = createSchedule(api);
    onUnlockedChange(true, 10);
    expect(api.idle.setDetectionInterval).toHaveBeenLastCalledWith(600);
    expect(api.alarms.create).toHaveBeenLastCalledWith("sync", { periodInMinutes: 5 });
    onUnlockedChange(true, 0);
    expect(api.idle.setDetectionInterval).toHaveBeenLastCalledWith(15);
  });

  test("locking stops the sync alarm", () => {
    const api = fakeChrome();
    createSchedule(api)(false, null);
    expect(api.alarms.clear).toHaveBeenCalledWith("sync");
    expect(api.alarms.create).not.toHaveBeenCalled();
  });
});
