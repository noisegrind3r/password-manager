import type { TwoFactorMethod } from "@pm/api";
import type { TwoFactorSubmission } from "@pm/client";
import { Button, Dialog, PasswordField } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVaultStore } from "../../vault/VaultProvider";
import { TwoFactorForm } from "../auth/TwoFactorForm";

type Challenge = { token: string; methods: TwoFactorMethod[]; webauthnOptions?: unknown };

function PasswordStep({
  onChallenge,
  onSuccess,
  onCancel,
}: {
  onChallenge: (challenge: Challenge) => void;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const store = useVaultStore();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const attempt = password;
    setBusy(true);
    setError(null);
    try {
      const result = await store.reauth(attempt);
      setPassword("");
      if (result.status === "ok") onSuccess();
      else
        onChallenge({
          token: result.challengeToken,
          methods: result.methods,
          webauthnOptions: result.webauthnOptions,
        });
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      <PasswordField
        label={t("auth.masterPassword")}
        showLabel={t("common.show")}
        hideLabel={t("common.hide")}
        required
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onCancel} disabled={busy}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {t("reauth.submit")}
        </Button>
      </div>
    </form>
  );
}

/** Master password, then a second factor when the account has one. */
export function ReauthDialog({
  open,
  onSuccess,
  onCancel,
}: {
  open: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const store = useVaultStore();
  const [challenge, setChallenge] = useState<Challenge | null>(null);

  const close = () => {
    setChallenge(null);
    onCancel();
  };

  async function submitSecondFactor(submission: TwoFactorSubmission) {
    if (!challenge) return;
    await store.reauthTwoFactor(challenge.token, submission);
    setChallenge(null);
    onSuccess();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()} title={t("reauth.title")}>
      {challenge ? (
        <TwoFactorForm
          methods={challenge.methods}
          webauthnOptions={challenge.webauthnOptions}
          onSubmit={submitSecondFactor}
          onCancel={close}
        />
      ) : (
        <PasswordStep onChallenge={setChallenge} onSuccess={onSuccess} onCancel={close} />
      )}
    </Dialog>
  );
}
