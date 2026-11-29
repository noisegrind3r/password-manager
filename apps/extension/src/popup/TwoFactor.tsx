import { Banner, Button, TextField } from "@pm/ui";
import { type FormEvent, useEffect, useState } from "react";
import { t } from "../i18n/t";
import type { ErrorCode } from "../shared/messages";
import { send } from "../shared/send";
import { errorMessage } from "./errors";
import type { TwoFactorChallenge } from "./SignIn";

const PING_EVERY_MS = 20_000;

type Method = "totp" | "recovery";

export function TwoFactor({
  challenge,
  error,
  onDone,
}: {
  challenge: TwoFactorChallenge;
  error: ErrorCode | null;
  /** Every attempt ends here, failed or not, so the app reloads the state. */
  onDone: (failed?: ErrorCode) => void;
}) {
  const { methods, webauthnOnly } = challenge;
  // WebAuthn-only: the recovery field is still offered and the server decides
  const available: Method[] = webauthnOnly ? ["recovery"] : methods;
  const [method, setMethod] = useState<Method>(available[0] ?? "recovery");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);

  // the pending sign-in lives in the worker's memory: a message every 20 s keeps it from suspending
  useEffect(() => {
    const timer = setInterval(() => void send({ type: "ping" }), PING_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const reply = await send<{ ok: true }>({ type: "twoFactor", method, code: code.trim() });
    setBusy(false);
    if (!reply.ok) setCode("");
    onDone(reply.ok ? undefined : reply.error);
  }

  async function cancel() {
    await send({ type: "cancelSignIn" });
    onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-lg">{t("twoFactor.title")}</h1>
      {webauthnOnly ? <Banner tone="warning">{t("twoFactor.webauthnOnly")}</Banner> : null}
      {!webauthnOnly && available.length > 1 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t("twoFactor.title")}</legend>
          {available.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="method"
                value={value}
                checked={method === value}
                onChange={() => setMethod(value)}
              />
              {t(value === "totp" ? "twoFactor.totp" : "twoFactor.recovery")}
            </label>
          ))}
        </fieldset>
      ) : null}
      <TextField
        label={
          available.length === 1
            ? t(available[0] === "totp" ? "twoFactor.totp" : "twoFactor.recovery")
            : t("twoFactor.code")
        }
        autoComplete="one-time-code"
        autoFocus
        required
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={error ? errorMessage(error) : null}
      />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} className="flex-1">
          {t("twoFactor.submit")}
        </Button>
        <Button onClick={() => void cancel()} disabled={busy}>
          {t("twoFactor.cancel")}
        </Button>
      </div>
    </form>
  );
}
