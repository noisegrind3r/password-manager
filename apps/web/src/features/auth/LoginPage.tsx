import { ApiError } from "@pm/client";
import { Button, Checkbox, PasswordField, TextField } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { t } from "../../i18n/t";
import { webDevice } from "../../lib/device";
import { errorMessage } from "../../lib/errors";
import { loadRememberedEmail, saveRememberedEmail } from "../../lib/remember-email";
import { useSignInFlow } from "../../vault/sign-in-flow";
import { useVaultStore } from "../../vault/VaultProvider";
import { AuthLayout } from "./AuthLayout";

export function LoginPage() {
  const store = useVaultStore();
  const { setFlow } = useSignInFlow();
  const navigate = useNavigate();
  const location = useLocation();
  const [initial] = useState(loadRememberedEmail);
  const handedOver = (location.state as { email?: unknown } | null)?.email;
  const [email, setEmail] = useState(typeof handedOver === "string" ? handedOver : initial.email);
  const [remember, setRemember] = useState(initial.remember);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const attempt = password;
    setPassword("");
    try {
      saveRememberedEmail(remember, email);
      const result = await store.signIn(email, attempt, webDevice());
      if (result.status === "two_factor_required") {
        setFlow({
          challengeToken: result.challengeToken,
          methods: result.methods,
          webauthnOptions: result.webauthnOptions,
        });
        navigate("/login/2fa");
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === "two_factor_setup_required") {
        navigate("/setup-2fa");
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t("auth.login.title")}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label={t("auth.email")}
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <PasswordField
          label={t("auth.masterPassword")}
          showLabel={t("common.show")}
          hideLabel={t("common.hide")}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <Checkbox
          label={t("auth.rememberEmail")}
          checked={remember}
          onCheckedChange={setRemember}
        />
        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" loading={busy}>
          {t("auth.signIn")}
        </Button>
      </form>
    </AuthLayout>
  );
}
