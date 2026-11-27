import { randomBytes } from "@pm/crypto";

const RANGE = 2 ** 32;

/** Uniform integer in [0, max) using rejection sampling over 32-bit values (no modulo bias). */
export function randomInt(max: number): number {
  if (!Number.isInteger(max) || max < 1 || max > RANGE) {
    throw new RangeError("max must be an integer in 1..2^32");
  }
  const limit = Math.floor(RANGE / max) * max;
  for (;;) {
    const bytes = randomBytes(4);
    const value = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
    if (value < limit) return value % max;
  }
}
