type Entry = { count: number; windowStart: number };

/**
 * In-memory counter of failed credential checks per key (normalized email). It is applied
 * equally to registered and unknown emails, so lockouts reveal nothing about registration.
 * Single-process only; a multi-instance deployment needs a shared store.
 */
export class FailureLimiter {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly maxFailures = 10,
    private readonly windowMs = 15 * 60_000,
  ) {}

  isBlocked(key: string, now: Date): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (now.getTime() - entry.windowStart >= this.windowMs) {
      this.entries.delete(key);
      return false;
    }
    return entry.count >= this.maxFailures;
  }

  recordFailure(key: string, now: Date): void {
    const entry = this.entries.get(key);
    if (!entry || now.getTime() - entry.windowStart >= this.windowMs) {
      this.entries.set(key, { count: 1, windowStart: now.getTime() });
    } else {
      entry.count += 1;
    }
    if (this.entries.size > 10_000) this.prune(now);
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  private prune(now: Date): void {
    for (const [key, entry] of this.entries) {
      if (now.getTime() - entry.windowStart >= this.windowMs) this.entries.delete(key);
    }
  }
}
