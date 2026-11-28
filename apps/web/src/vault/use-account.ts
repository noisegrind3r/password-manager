import type { AccountResponse } from "@pm/api";
import { useCallback, useEffect, useState } from "react";
import { useVault, useVaultStore } from "./VaultProvider";

/** Account details (2FA status, settings); loaded while the vault is unlocked. */
export function useAccount(): { account: AccountResponse | null; reload: () => Promise<void> } {
  const store = useVaultStore();
  const unlocked = useVault().state === "unlocked";
  const [account, setAccount] = useState<AccountResponse | null>(null);

  const reload = useCallback(async () => {
    try {
      setAccount(await store.api.account());
    } catch {
      // keep the previous value; the banner is advisory
    }
  }, [store]);

  useEffect(() => {
    if (!unlocked) {
      setAccount(null);
      return;
    }
    let active = true;
    store.api.account().then(
      (value) => {
        if (active) setAccount(value);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [store, unlocked]);

  return { account, reload };
}
