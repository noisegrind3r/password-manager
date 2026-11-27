import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import { useSignInFlow } from "../vault/sign-in-flow";
import { useVault, useVaultStore } from "../vault/VaultProvider";
import { type AccessRequirement, decideAccess } from "./access";

function Guard({ required }: { required: AccessRequirement }) {
  const snapshot = useVault();
  const store = useVaultStore();
  const { flow } = useSignInFlow();
  const redirect = decideAccess(required, snapshot, flow !== null && store.isSignInPending());
  return redirect ? <Navigate to={redirect} replace /> : <Outlet />;
}

export const RequireSignedOut = () => <Guard required={{ need: "signed-out" }} />;
export const RequirePendingSignIn = () => <Guard required={{ need: "pending" }} />;

export function RequireLocked() {
  const [params] = useSearchParams();
  return <Guard required={{ need: "locked", returnTo: params.get("returnTo") }} />;
}

export function RequireUnlocked() {
  const location = useLocation();
  return <Guard required={{ need: "unlocked", here: location.pathname + location.search }} />;
}

export function RequireAdmin() {
  const location = useLocation();
  return <Guard required={{ need: "admin", here: location.pathname + location.search }} />;
}
