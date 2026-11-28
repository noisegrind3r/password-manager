import { isApiError, SESSION_KEY, type VaultStore } from "@pm/client";

/**
 * After a probe answered session_expired: the client clears the stored token only when it was
 * the probe's own, so a locked store with no token left is really dead. A token still stored is
 * a newer one (another tab signed in) and must not be revoked.
 */
export function shouldSignOutLocked(
  state: "signed-out" | "locked" | "unlocked",
  liveToken: string | null,
): boolean {
  return state === "locked" && liveToken === null;
}

/** Checks the stored token of a locked vault; signs out only when it is provably dead. */
export function probeLockedSession(store: VaultStore, isMounted: () => boolean): void {
  store.api.account().catch((caught: unknown) => {
    if (!isApiError(caught, "session_expired") || !isMounted()) return;
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(SESSION_KEY);
    } catch {
      return;
    }
    if (shouldSignOutLocked(store.getSnapshot().state, token)) void store.signOut();
  });
}
