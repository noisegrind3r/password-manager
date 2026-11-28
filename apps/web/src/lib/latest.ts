/** Stale-result guard: `begin()` returns a check that is true only until the next `begin()`. */
export function createLatest(): { begin: () => () => boolean } {
  let current = 0;
  return {
    begin() {
      current += 1;
      const mine = current;
      return () => mine === current;
    },
  };
}

/** Key identifying what a strength score was computed for. */
export function strengthKey(password: string, userInputs: string[]): string {
  return JSON.stringify([password, userInputs]);
}
