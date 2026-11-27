import type { TwoFactorMethod } from "@pm/api";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

export type PendingSignIn = {
  challengeToken: string;
  methods: TwoFactorMethod[];
  webauthnOptions?: unknown;
};

type SignInFlow = { flow: PendingSignIn | null; setFlow: (flow: PendingSignIn | null) => void };

const SignInFlowContext = createContext<SignInFlow | null>(null);

/** Kept in memory only: a reload on /login/2fa drops it and the guard sends the user to /login. */
export function SignInFlowProvider({ children }: { children: ReactNode }) {
  const [flow, setFlow] = useState<PendingSignIn | null>(null);
  const value = useMemo(() => ({ flow, setFlow }), [flow]);
  return <SignInFlowContext value={value}>{children}</SignInFlowContext>;
}

export function useSignInFlow(): SignInFlow {
  const value = useContext(SignInFlowContext);
  if (!value) throw new Error("useSignInFlow must be used inside <SignInFlowProvider>");
  return value;
}
