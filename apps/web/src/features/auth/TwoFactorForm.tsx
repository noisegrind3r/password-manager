import type { TwoFactorMethod } from "@pm/api";
import type { TwoFactorSubmission } from "@pm/client";
import { Button, TextField } from "@pm/ui";
import { startAuthentication } from "@simplewebauthn/browser";
import { type FormEvent, useEffect, useState } from "react";
import { type MessageKey, t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";

const ORDER: TwoFactorMethod[] = ["totp", "webauthn", "recovery"];
const LABELS: Record<TwoFactorMethod, MessageKey> = {
  totp: "auth.twoFactor.totp",
  webauthn: "auth.twoFactor.webauthn",
  recovery: "auth.twoFactor.recovery",
};

type AuthOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];

export function TwoFactorForm({
  methods,
  webauthnOptions,
  onSubmit,
  onCancel,
}: {
  methods: TwoFactorMethod[];
  webauthnOptions?: unknown;
  onSubmit: (submission: TwoFactorSubmission) => Promise<void>;
  onCancel?: () => void;
}) {
  const available = ORDER.filter((method) => methods.includes(method));
  const [method, setMethod] = useState<TwoFactorMethod>(available[0] ?? "totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = available[0];
  const offered = available.includes(method);

  useEffect(() => {
    if (!offered && first !== undefined) setMethod(first);
  }, [offered, first]);

  async function run(build: () => Promise<TwoFactorSubmission>) {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(await build());
    } catch (caught) {
      setError(errorMessage(caught));
      setCode("");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (method === "webauthn") {
      void run(async () => {
        const assertion = await startAuthentication({
          optionsJSON: webauthnOptions as AuthOptions,
        });
        return { method: "webauthn", assertion: assertion as unknown as Record<string, unknown> };
      });
    } else {
      void run(async () => ({ method, code: code.trim() }));
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2" disabled={busy}>
        <legend className="mb-1 font-medium text-sm">{t("auth.twoFactor.method")}</legend>
        {available.map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="two-factor-method"
              value={value}
              checked={method === value}
              onChange={() => {
                setMethod(value);
                setError(null);
              }}
            />
            {t(LABELS[value])}
          </label>
        ))}
      </fieldset>
      {method === "webauthn" ? null : (
        <TextField
          label={t("auth.twoFactor.code")}
          autoComplete="one-time-code"
          inputMode={method === "totp" ? "numeric" : "text"}
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      )}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          {method === "webauthn" ? t("auth.twoFactor.useKey") : t("auth.twoFactor.submit")}
        </Button>
        {onCancel ? (
          <Button type="button" onClick={onCancel} disabled={busy}>
            {t("auth.twoFactor.cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
