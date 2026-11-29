import { Banner, Spinner } from "@pm/ui";
import { useCallback, useEffect, useState } from "react";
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

export function App({ tabId }: { tabId?: number }) {
  const [state, setState] = useState<PopupState | null>(null);
  const [error, setError] = useState<ErrorCode | null>(null);

  const refresh = useCallback(async () => {
    const reply = await send<{ ok: true; state: PopupState }>({ type: "getState", tabId });
    if (reply.ok) {
      setState(reply.state);
      setError(null);
    } else setError(reply.error);
  }, [tabId]);

  useEffect(() => {
    void refresh();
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
          onSignedIn={() => void refresh()}
          onTwoFactor={twoFactor}
        />
      );
    case "two-factor":
      return <TwoFactor challenge={state} onDone={() => void refresh()} />;
    case "locked":
      return <Unlock email={state.email} onDone={() => void refresh()} />;
    case "unlocked":
      return <VaultView state={state} rpc={rpc} onLock={() => void lock()} />;
  }
}
