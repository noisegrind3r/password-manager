/** The parts of the chrome API the schedule drives (a fake in tests). */
export type ScheduleApi = {
  idle: { setDetectionInterval(seconds: number): void };
  alarms: {
    create(name: string, info: { periodInMinutes: number }): Promise<void>;
    clear(name: string): Promise<boolean>;
  };
};

/** Idle detection follows the account's lock timeout; the sync alarm runs only while unlocked. */
export function createSchedule(
  api: ScheduleApi,
): (unlocked: boolean, lockTimeoutMinutes: number | null) => void {
  return (unlocked, lockTimeoutMinutes) => {
    if (unlocked) {
      api.idle.setDetectionInterval(Math.max(15, (lockTimeoutMinutes ?? 0) * 60));
      api.alarms.create("sync", { periodInMinutes: 5 }).catch(() => {});
    } else {
      api.alarms.clear("sync").catch(() => {});
    }
  };
}
