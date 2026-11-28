import { isApiError } from "@pm/client";
import { Button, PasswordField, TextField } from "@pm/ui";
import QRCode from "qrcode";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { probeLockedSession } from "../../vault/dead-session";
import { useVaultStore } from "../../vault/VaultProvider";
import { AuthLayout } from "../auth/AuthLayout";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog";

type Setup = { secret: string; qr: string };
type Action = () => Promise<void>;

/**
 * Forced second-factor setup for a locked session. `useReauth` needs an unlocked vault, so the
 * re-authentication goes straight through the auth service with the master password.
 */
export function SetupTwoFactorPage() {
  const store = useVaultStore();
  const [email, setEmail] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [finished, setFinished] = useState(false);
  const [password, setPassword] = useState("");
  // the action to repeat once the master password has been confirmed
  const [reauthFor, setReauthFor] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    store.api
      .account()
      .then((account) => {
        if (current) setEmail(account.email);
      })
      .catch((caught: unknown) => {
        if (!current) return;
        if (isApiError(caught, "session_expired")) probeLockedSession(store, () => current);
        else setError(errorMessage(caught));
      });
    return () => {
      current = false;
    };
  }, [store]);

  async function run(action: Action, retryWith: Action = action) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setReauthFor(null);
    } catch (caught) {
      if (isApiError(caught, "reauth_required")) setReauthFor(() => retryWith);
      else setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const connect: Action = async () => {
    const response = await store.api.totpSetup();
    const svg = await QRCode.toString(response.otpauthUri, { type: "svg" });
    setSetup({ secret: response.secret, qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` });
    setCode("");
  };

  const confirmCode: Action = async () => {
    const response = await store.api.totpConfirm(code.trim());
    setSetup(null);
    setCode("");
    if (response.recoveryCodes?.length) setCodes(response.recoveryCodes);
    else setFinished(true);
  };

  function submitReauth(event: FormEvent) {
    event.preventDefault();
    const action = reauthFor;
    if (!action || email === null) return;
    const attempt = password;
    setPassword("");
    void run(async () => {
      const result = await store.auth.reauth(email, attempt);
      if (result.status !== "ok") throw new Error("unexpected second factor challenge");
      await action();
    }, action); // a repeated reauth_required keeps the original action: this closure holds the password
  }

  function submitUnlock(event: FormEvent) {
    event.preventDefault();
    const attempt = password;
    setPassword("");
    void run(() => store.unlock(attempt));
  }

  const passwordField = (
    <PasswordField
      label={t("auth.masterPassword")}
      showLabel={t("common.show")}
      hideLabel={t("common.hide")}
      required
      autoFocus
      value={password}
      onChange={(event) => setPassword(event.target.value)}
    />
  );

  const errorLine = error ? (
    <p role="alert" className="text-danger text-sm">
      {error}
    </p>
  ) : null;

  let body: ReactNode;
  if (finished) {
    body = (
      <form onSubmit={submitUnlock} className="flex flex-col gap-4">
        {passwordField}
        {errorLine}
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {t("setup2fa.open")}
          </Button>
        </div>
      </form>
    );
  } else if (reauthFor) {
    body = (
      <form onSubmit={submitReauth} className="flex flex-col gap-4">
        <p className="text-sm">{t("setup2fa.reauthHint")}</p>
        {passwordField}
        {errorLine}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" loading={busy}>
            {t("reauth.submit")}
          </Button>
          <Button type="button" disabled={busy} onClick={() => setReauthFor(null)}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    );
  } else if (setup) {
    body = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(confirmCode);
        }}
        className="flex flex-col gap-4"
      >
        <img src={setup.qr} alt={t("security.totp.qrAlt")} className="size-48 bg-white p-2" />
        <div>
          <p className="text-muted text-sm">{t("security.totp.secret")}</p>
          <p data-testid="totp-secret" className="break-all font-mono">
            {setup.secret}
          </p>
        </div>
        <TextField
          label={t("security.totp.code")}
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        {errorLine}
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {t("security.totp.confirm")}
          </Button>
        </div>
      </form>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {errorLine}
        <div className="flex gap-2">
          <Button
            variant="primary"
            loading={busy}
            disabled={email === null}
            onClick={() => void run(connect)}
          >
            {t("setup2fa.connect")}
          </Button>
          <Button variant="ghost" onClick={() => void store.signOut()}>
            {t("auth.signOut")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <AuthLayout title={t("setup2fa.title")}>
      <p className="mb-4 text-sm">{t("setup2fa.text")}</p>
      {body}
      <RecoveryCodesDialog
        codes={codes}
        onClose={() => {
          setCodes(null);
          setFinished(true);
        }}
      />
    </AuthLayout>
  );
}
