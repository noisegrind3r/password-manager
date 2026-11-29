import { Banner, Spinner } from "@pm/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PopupState } from "../background/controller";
import type { ErrorCode, Failure, Request } from "../shared/messages";
import { send } from "../shared/send";
import { errorMessage } from "./errors";
import type { Rpc } from "./rpc";
import { SetupNeeded } from "./SetupNeeded";
import { SignIn, type TwoFactorChallenge } from "./SignIn";
import { TwoFactor } from "./TwoFactor";
import { Unlock } from "./Unlock";
import { VaultView } from "./VaultView";

const FOLLOW_UP_MS = 1500;
const MAX_FOLLOW_UPS = 6;

export function App({ tabId }: { tabId?: number }) {
  const [state, setState] = useState<PopupState | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);

  // the error of the last action; it survives the state reload that follows every action
  const [notice, setNotice] = useState<ErrorCode | null>(null);

  const refresh = useCallback(
    async (failed?: ErrorCode, quiet = false) => {
      const reply = await send<{ ok: true; state: PopupState }>({ type: "getState", tabId });
      if (reply.ok) {
        setState(reply.state);
        setError(null);
      } else setError(reply.error);
      if (!quiet) setNotice(failed ?? null);
    },
    [tabId],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // the worker answers from its cache while it syncs; ask again, a few times, until it is done
  const followUps = useRef(0);
  useEffect(() => {
    if (!(state?.view === "unlocked" && state.syncing)) {
      followUps.current = 0;
      return;
    }
    if (followUps.current >= MAX_FOLLOW_UPS) return;
    const timer = setTimeout(() => {
      followUps.current += 1;
      void refresh(undefined, true);
    }, FOLLOW_UP_MS);
    return () => clearTimeout(timer);
  }, [state, refresh]);

  // the worker locks in the background (idle, screen lock): its session keys disappear
  useEffect(() => {
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "session" && "keys" in changes) void refresh();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [refresh]);

  const rpc: Rpc = useCallback(
    async <T,>(request: Request): Promise<T | Failure> => {
      const reply = await send<T>(request);
      const failure = reply as Partial<Failure>;
      if (
        failure.ok === false &&
        (failure.error === "locked" || failure.error === "session_expired")
      ) {
        void refresh();
      }
      return reply;
    },
    [refresh],
  );

  async function lock() {
    await send({ type: "lock" });
    await refresh();
  }

  function twoFactor({ methods, webauthnOnly }: TwoFactorChallenge) {
    setNotice(null);
    setState({ view: "two-factor", methods, webauthnOnly });
  }

  if (!state) {
    return error ? (
      <Banner tone="error" className="m-4">
        {errorMessage(error)}
      </Banner>
    ) : (
      <div className="flex justify-center p-8">
        <Spinner />
      </div>
    );
  }
  switch (state.view) {
    case "setup":
      return <SetupNeeded />;
    case "signed-out":
      return (
        <SignIn
          serverUrl={state.serverUrl}
          error={notice}
          onDone={(failed) => void refresh(failed)}
          onTwoFactor={twoFactor}
        />
      );
    case "two-factor":
      return (
        <TwoFactor challenge={state} error={notice} onDone={(failed) => void refresh(failed)} />
      );
    case "locked":
      return (
        <Unlock email={state.email} error={notice} onDone={(failed) => void refresh(failed)} />
      );
    case "unlocked":
      return <VaultView state={state} rpc={rpc} onLock={() => void lock()} />;
  }
}
