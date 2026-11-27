import type { z } from "zod";
import { errors } from "./errors";

/** Validates untrusted input; throws a 400 problem listing every issue. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw errors.validation("Request validation failed", {
      issues: result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}
