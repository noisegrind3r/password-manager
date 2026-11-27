import type { Config } from "./config";
import type { Db } from "./db/client";
import type { FailureLimiter } from "./security/failure-limiter";

/** Dependencies shared by all route handlers. */
export type Ctx = {
  db: Db;
  config: Config;
  now: () => Date;
  limiter: FailureLimiter;
};
