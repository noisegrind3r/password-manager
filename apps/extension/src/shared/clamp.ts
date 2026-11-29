/** An integer within [min, max]; anything that is not an integer becomes `fallback`. */
export function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
}
