import type { TwoFactorSubmission } from "@pm/client";
import { useNavigate } from "react-router";
import { t } from "../../i18n/t";
import { useSignInFlow } from "../../vault/sign-in-flow";
import { useVaultStore } from "../../vault/VaultProvider";
import { AuthLayout } from "./AuthLayout";
import { TwoFactorForm } from "./TwoFactorForm";

export function TwoFactorPage() {
  const store = useVaultStore();
  const { flow, setFlow } = useSignInFlow();
  const navigate = useNavigate();
  if (!flow) return null;

  async function submit(submission: TwoFactorSubmission) {
    if (!flow) return;
    try {
      await store.completeTwoFactor(flow.challengeToken, submission);
    } catch (caught) {
      if (!store.isSignInPending()) {
        // the challenge expired or was superseded: retrying here cannot work
        setFlow(null);
        navigate("/login");
      }
      throw caught;
    }
    setFlow(null);
  }

  function cancel() {
    store.cancelSignIn();
    setFlow(null);
    navigate("/login");
  }

  return (
    <AuthLayout title={t("auth.twoFactor.title")}>
      <TwoFactorForm
        methods={flow.methods}
        webauthnOptions={flow.webauthnOptions}
        onSubmit={submit}
        onCancel={cancel}
      />
    </AuthLayout>
  );
}
