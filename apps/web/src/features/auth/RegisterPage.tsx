import { ApiError } from "@pm/client";
import { Button, Checkbox, PasswordField, TextField } from "@pm/ui";
import { hibpCount } from "@pm/vault";
import { type FormEvent, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { t } from "../../i18n/t";
import { webDevice } from "../../lib/device";
import { errorMessage } from "../../lib/errors";
import { createLatest } from "../../lib/latest";
import { useVaultStore } from "../../vault/VaultProvider";
import { AuthLayout } from "./AuthLayout";
import { EmergencySheet } from "./EmergencySheet";
import { StrengthMeter, useStrength } from "./StrengthMeter";

const MIN_LENGTH = 12;

export function RegisterPage() {
  const store = useVaultStore();
  const [params] = useSearchParams();
  const invite = params.get("invite");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [breached, setBreached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState<string | null>(null);
  const strength = useStrength(password, [email]);
  const score = strength.score;
  const navigate = useNavigate();
  const breachCheck = useRef(createLatest());

  if (!invite) {
    return (
      <AuthLayout title={t("auth.register.title")}>
        <p>{t("auth.register.inviteNeeded")}</p>
      </AuthLayout>
    );
  }

  if (registered !== null) {
    return (
      <EmergencySheet
        email={registered}
        onContinue={async () => {
          const attempt = password;
          setPassword("");
          setRepeat("");
          try {
            await store.signIn(registered, attempt, webDevice());
          } catch (caught) {
            // the password is gone: never retry with it, send the user to a normal sign-in
            if (caught instanceof ApiError && caught.code === "two_factor_setup_required") {
              navigate("/setup-2fa");
            } else {
              navigate("/login", { state: { email: registered } });
            }
          }
        }}
      />
    );
  }

  const mismatch = repeat !== "" && repeat !== password;
  const canSubmit =
    password.length >= MIN_LENGTH &&
    score !== null &&
    score >= 3 &&
    password === repeat &&
    acknowledged;

  async function checkBreach() {
    if (!password) return;
    const isCurrent = breachCheck.current.begin();
    try {
      const count = await hibpCount(password);
      if (isCurrent()) setBreached(count > 0);
    } catch {
      if (isCurrent()) setBreached(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit || !invite) return;
    setBusy(true);
    setError(null);
    try {
      await store.auth.register(email, password, invite);
      setRegistered(email);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t("auth.register.title")}>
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
          onChange={(event) => {
            setPassword(event.target.value);
            breachCheck.current.begin();
            setBreached(false);
          }}
          onBlur={() => void checkBreach()}
        />
        <StrengthMeter score={strength.shown} hasPassword={password !== ""} />
        {breached ? (
          <p role="status" className="text-sm text-warning">
            {t("auth.register.breached")}
          </p>
        ) : null}
        <PasswordField
          label={t("auth.repeatPassword")}
          showLabel={t("common.show")}
          hideLabel={t("common.hide")}
          required
          value={repeat}
          error={mismatch ? t("auth.register.mismatch") : null}
          onChange={(event) => setRepeat(event.target.value)}
        />
        <Checkbox
          label={t("auth.register.acknowledge")}
          checked={acknowledged}
          onCheckedChange={setAcknowledged}
        />
        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" loading={busy} disabled={!canSubmit}>
          {t("auth.register.submit")}
        </Button>
      </form>
    </AuthLayout>
  );
}
