import {
  AuthService,
  createApiClient,
  localStorageTokenStore,
  type VaultSnapshot,
  VaultStore,
} from "@pm/client";
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";

const VaultContext = createContext<VaultStore | null>(null);

export function createAppStore(): VaultStore {
  const tokens = localStorageTokenStore(window.localStorage);
  const api = createApiClient({ baseUrl: "/api/v1", tokenStore: tokens });
  return new VaultStore({ api, auth: new AuthService(api, tokens), tokens });
}

export function VaultProvider({ store, children }: { store: VaultStore; children: ReactNode }) {
  useActivityTracking(store);
  return <VaultContext value={store}>{children}</VaultContext>;
}

export function useVaultStore(): VaultStore {
  const store = useContext(VaultContext);
  if (!store) throw new Error("useVaultStore must be used inside <VaultProvider>");
  return store;
}

export function useVault(): VaultSnapshot {
  const store = useVaultStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** Activity resets auto-lock; focus and other tabs' session changes trigger a check; Ctrl+Shift+L locks. */
function useActivityTracking(store: VaultStore): void {
  useEffect(() => {
    const touch = () => store.touch();
    const focus = () => store.onFocus();
    const visibility = () => {
      if (document.visibilityState === "visible") store.onFocus();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === "KeyL") {
        event.preventDefault();
        store.lock("manual");
        return;
      }
      store.touch();
    };
    const storage = (event: StorageEvent) => {
      if (event.key !== "pm.session" && event.key !== null) return;
      // onFocus() does nothing without an open session, so a locked tab learns about a sign-out
      // in another tab here. signOut() only clears the stored token if it is still the one held.
      if (
        store.getSnapshot().state === "locked" &&
        (event.key === null || event.newValue === null)
      ) {
        void store.signOut();
        return;
      }
      store.onFocus();
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", keydown);
    window.addEventListener("focus", focus);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("focus", focus);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [store]);
}
