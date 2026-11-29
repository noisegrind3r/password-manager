import { insert, insertNewPassword, insertOtp, scout } from "./fields";

// biome-ignore lint/suspicious/noExplicitAny: assigned on the page's isolated-world global
(globalThis as any).__pmPage = { scout, insert, insertNewPassword, insertOtp };
