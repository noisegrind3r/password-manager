import { SESSION_KEY } from "@pm/client";

export type StorageAction = "sign-out" | "focus" | "none";

/**
 * What a `storage` event means for this tab. A locked tab has no session for `onFocus()` to
 * check, so it signs out itself, but only if the token is really gone now: the event may be
 * stale (another tab signed out and straight back in).
 */
export function storageAction(
  event: { key: string | null },
  state: "signed-out" | "locked" | "unlocked",
  liveToken: string | null,
): StorageAction {
  if (event.key !== null && event.key !== SESSION_KEY) return "none";
  if (state === "locked" && liveToken === null) return "sign-out";
  return "focus";
}
