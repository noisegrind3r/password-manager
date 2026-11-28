import { isApiError } from "@pm/client";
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
import { ReauthDialog } from "./ReauthDialog";

/** The user dismissed the re-authentication dialog; callers ignore it silently. */
export class ReauthCancelledError extends Error {
  constructor() {
    super("reauth cancelled");
    this.name = "ReauthCancelledError";
  }
}

type Run = <T>(action: () => Promise<T>) => Promise<T>;
type Waiter = { resolve: () => void; reject: (error: Error) => void };

const ReauthContext = createContext<Run | null>(null);

/** Runs an action; if the server asks for re-authentication, asks the user and runs it again. */
export function ReauthProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const waiters = useRef<Waiter[]>([]);

  const ask = useCallback(
    () =>
      new Promise<void>((resolve, reject) => {
        waiters.current.push({ resolve, reject });
        setOpen(true);
      }),
    [],
  );

  const settle = useCallback((ok: boolean) => {
    const pending = waiters.current;
    waiters.current = [];
    setOpen(false);
    for (const waiter of pending) {
      if (ok) waiter.resolve();
      else waiter.reject(new ReauthCancelledError());
    }
  }, []);

  // pending callers must not hang if the provider goes away
  useEffect(() => () => settle(false), [settle]);

  const run = useMemo<Run>(
    () => async (action) => {
      try {
        return await action();
      } catch (caught) {
        if (!isApiError(caught, "reauth_required")) throw caught;
      }
      await ask();
      return action();
    },
    [ask],
  );

  return (
    <ReauthContext value={run}>
      {children}
      <ReauthDialog open={open} onSuccess={() => settle(true)} onCancel={() => settle(false)} />
    </ReauthContext>
  );
}

export function useReauth(): Run {
  const run = useContext(ReauthContext);
  if (!run) throw new Error("useReauth must be used inside <ReauthProvider>");
  return run;
}
