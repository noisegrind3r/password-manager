import type { UserSettings } from "@pm/api";
import { Button, ConfirmDialog, PasswordField, SelectField, TextField, useToast } from "@pm/ui";
import { hibpCount } from "@pm/vault";
import { type FormEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { createLatest } from "../../lib/latest";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { StrengthMeter, useStrength } from "../auth/StrengthMeter";
import { ReauthCancelledError, useReauth } from "./reauth";

const MIN_LENGTH = 12;

function PreferencesForm({ settings }: { settings: UserSettings }) {
  const store = useVaultStore();
  const toast = useToast();
  const [timeout, setTimeoutValue] = useState(String(settings.lockTimeoutMinutes));
  const [match, setMatch] = useState<UserSettings["defaultUriMatch"]>(settings.defaultUriMatch);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const minutes = Number(timeout);
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await store.updateSettings({ defaultUriMatch: match, lockTimeoutMinutes: minutes });
      toast(t("settings.saved"), "success");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      <TextField
        label={t("settings.lockTimeout")}
        type="number"
        inputMode="numeric"
        min={1}
        max={1440}
        value={timeout}
        error={valid ? null : t("settings.lockTimeoutRange")}
        onChange={(event) => setTimeoutValue(event.target.value)}
      />
      <SelectField
        label={t("settings.uriMatch")}
        value={match}
        options={[
          { value: "domain", label: t("settings.uriMatch.domain") },
          { value: "host", label: t("settings.uriMatch.host") },
        ]}
        onChange={(event) => setMatch(event.target.value as UserSettings["defaultUriMatch"])}
      />
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={busy} disabled={!valid}>
          {t("settings.save")}
        </Button>
      </div>
    </form>
  );
}

function PasswordChange({ email }: { email: string }) {
  const store = useVaultStore();
  const reauth = useReauth();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [breached, setBreached] = useState(false);
  const breachCheck = useRef(createLatest());
  const strength = useStrength(password, [email]);
  const mismatch = repeat !== "" && repeat !== password;
  const canSubmit =
    password.length >= MIN_LENGTH &&
    strength.score !== null &&
    strength.score >= 3 &&
    password === repeat;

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
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      await reauth(() => store.changePassword(password));
      breachCheck.current.begin();
      setBreached(false);
      setPassword("");
      setRepeat("");
      toast(t("settings.passwordChanged"), "success");
    } catch (caught) {
      if (!(caught instanceof ReauthCancelledError)) setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      <PasswordField
        label={t("settings.newPassword")}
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
        label={t("settings.repeatNewPassword")}
        showLabel={t("common.show")}
        hideLabel={t("common.hide")}
        required
        value={repeat}
        error={mismatch ? t("auth.register.mismatch") : null}
        onChange={(event) => setRepeat(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={busy} disabled={!canSubmit}>
          {t("settings.changePassword")}
        </Button>
      </div>
    </form>
  );
}

function AccountDeletion({ email }: { email: string }) {
  const store = useVaultStore();
  const reauth = useReauth();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setError(null);
    try {
      await reauth(() => store.deleteAccount());
    } catch (caught) {
      if (!(caught instanceof ReauthCancelledError)) setError(errorMessage(caught));
      throw caught; // keeps the dialog open
    }
    navigate("/login");
  }

  return (
    <div className="flex flex-col gap-4">
      <TextField
        label={t("settings.deleteEmail")}
        type="email"
        autoComplete="off"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      <div>
        <Button variant="danger" disabled={typed !== email} onClick={() => setOpen(true)}>
          {t("settings.deleteAccount")}
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
        title={t("settings.deleteTitle")}
        description={error ?? t("settings.deleteText")}
        confirmLabel={t("settings.deleteConfirm")}
        cancelLabel={t("common.cancel")}
        danger
        onConfirm={confirm}
      />
    </div>
  );
}

export function AccountSettings() {
  const snapshot = useVault();
  if (snapshot.state !== "unlocked") return null;
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4" aria-labelledby="settings-preferences">
        <h2 id="settings-preferences" className="font-medium text-lg">
          {t("settings.account")}
        </h2>
        <TextField label={t("settings.email")} value={snapshot.email} readOnly />
        <PreferencesForm settings={snapshot.settings} />
      </section>
      <section className="flex flex-col gap-4" aria-labelledby="settings-password">
        <h2 id="settings-password" className="font-medium text-lg">
          {t("settings.changePassword")}
        </h2>
        <PasswordChange email={snapshot.email} />
      </section>
      <section className="flex flex-col gap-4" aria-labelledby="settings-delete">
        <h2 id="settings-delete" className="font-medium text-lg">
          {t("settings.deleteAccount")}
        </h2>
        <AccountDeletion email={snapshot.email} />
      </section>
    </div>
  );
}
