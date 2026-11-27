import type { VaultSnapshot } from "@pm/client";
import { safeReturnTo } from "../lib/return-to";

export type AccessRequirement =
  | { need: "signed-out" }
  | { need: "pending" }
  | { need: "locked"; returnTo?: string | null }
  | { need: "unlocked"; here: string }
  | { need: "admin"; here: string };

/** Where to send the user instead, or null when the page may render. */
export function decideAccess(
  required: AccessRequirement,
  snapshot: VaultSnapshot,
  pendingSignIn: boolean,
): string | null {
  const state = snapshot.state;
  switch (required.need) {
    case "signed-out":
      return state === "signed-out" ? null : state === "locked" ? "/unlock" : "/vault";
    case "pending":
      if (state === "unlocked") return "/vault";
      return state === "signed-out" && pendingSignIn ? null : "/login";
    case "locked":
      if (state === "locked") return null;
      if (state === "signed-out") return "/login";
      return safeReturnTo(required.returnTo) ?? "/vault";
    case "unlocked":
    case "admin":
      if (state === "signed-out") return "/login";
      if (state === "locked") return `/unlock?returnTo=${encodeURIComponent(required.here)}`;
      if (required.need === "admin" && snapshot.role !== "admin") return "/vault";
      return null;
  }
}
