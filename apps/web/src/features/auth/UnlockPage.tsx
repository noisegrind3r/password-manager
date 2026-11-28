import { Button, PasswordField } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { AuthLayout } from "./AuthLayout";

export function UnlockPage() {
  const store = useVaultStore();
  const snapshot = useVault();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reason = snapshot.state === "locked" ? snapshot.reason : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const attempt = password;
    setPassword("");
    try {
      await store.unlock(attempt);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t("auth.unlock.title")}>
      {reason === "timeout" ? (
        <p className="text-muted text-sm">{t("auth.unlock.timeout")}</p>
      ) : null}
      {reason === "password-changed" ? (
        <p className="text-muted text-sm">{t("auth.unlock.passwordChanged")}</p>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-4">
        <PasswordField
          label={t("auth.masterPassword")}
          showLabel={t("common.show")}
          hideLabel={t("common.hide")}
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" loading={busy}>
            {t("auth.unlock.submit")}
          </Button>
          <Button type="button" variant="ghost" onClick={() => void store.signOut()}>
            {t("auth.signOut")}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}
