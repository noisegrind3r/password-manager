import type { Failure, Request } from "../shared/messages";

/** Sends a request; a `locked` or `session_expired` answer also makes the popup reload its state. */
export type Rpc = <T>(request: Request) => Promise<T | Failure>;
/** One shared status line: what the last copy or fill did. */
export type Notify = (message: string) => void;
