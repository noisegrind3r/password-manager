import {
  AuthService,
  createApiClient,
  localStorageTokenStore,
  SESSION_KEY,
  type VaultSnapshot,
  VaultStore,
} from "@pm/client";
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";
import { storageAction } from "./storage-action";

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
      const action = storageAction(
        event,
        store.getSnapshot().state,
        window.localStorage.getItem(SESSION_KEY),
      );
      if (action === "sign-out") void store.signOut();
      else if (action === "focus") store.onFocus();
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
