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
