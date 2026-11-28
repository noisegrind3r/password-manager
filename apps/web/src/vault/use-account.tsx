import type { AccountResponse } from "@pm/api";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { errorMessage } from "../lib/errors";
import { createLatest } from "../lib/latest";
import { useVault, useVaultStore } from "./VaultProvider";

type AccountState = {
  account: AccountResponse | null;
  /** Message of the last failed load; cleared by the next successful one. */
  error: string | null;
  reload: () => Promise<void>;
};

const AccountContext = createContext<AccountState | null>(null);

/** Shared account details (2FA status, settings); mount where unlocked routes render. */
export function AccountProvider({ children }: { children: ReactNode }) {
  const store = useVaultStore();
  const unlocked = useVault().state === "unlocked";
  const [account, setAccount] = useState<AccountResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(createLatest());

  const reload = useCallback(async () => {
    const isCurrent = latest.current.begin();
    try {
      const value = await store.api.account();
      if (isCurrent()) {
        setAccount(value);
        setError(null);
      }
    } catch (caught) {
      // keep the previous value; callers treat the account as advisory
      if (isCurrent()) setError(errorMessage(caught));
    }
  }, [store]);

  useEffect(() => {
    if (!unlocked) {
      latest.current.begin();
      setAccount(null);
      setError(null);
      return;
    }
    void reload();
  }, [unlocked, reload]);

  const value = useMemo(() => ({ account, error, reload }), [account, error, reload]);
  return <AccountContext value={value}>{children}</AccountContext>;
}

export function useAccount(): AccountState {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useAccount must be used inside <AccountProvider>");
  return value;
}
