/**
 * Render-time generation counter: `at(...inputs)` returns a number that changes on the very call
 * where any input differs from the previous call, and stays the same while the inputs repeat.
 * Holds only the latest inputs (no history), so nothing outlives the current render's props.
 */
export function createInputGeneration(): { at: (...inputs: string[]) => number } {
  let previous: string[] | null = null;
  let generation = 0;
  return {
    at(...inputs) {
      if (
        previous === null ||
        previous.length !== inputs.length ||
        previous.some((value, i) => value !== inputs[i])
      ) {
        generation += 1;
        previous = inputs;
      }
      return generation;
    },
  };
}
