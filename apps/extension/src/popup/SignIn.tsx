import { Banner, Button, PasswordField, TextField } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { t } from "../i18n/t";
import type { ErrorCode, Failure } from "../shared/messages";
import { send } from "../shared/send";
import { errorMessage } from "./errors";

export type TwoFactorChallenge = { methods: ("totp" | "recovery")[]; webauthnOnly: boolean };
type SignInReply = { ok: true; twoFactor?: TwoFactorChallenge } | Failure;

export function SignIn({
  serverUrl,
  error,
  onDone,
  onTwoFactor,
}: {
  serverUrl: string;
  /** The last failed attempt, kept by the app across the state reload. */
  error: ErrorCode | null;
  /** Every attempt ends here, failed or not, so the app reloads the state. */
  onDone: (failed?: ErrorCode) => void;
  onTwoFactor: (challenge: TwoFactorChallenge) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const attempt = password;
    setPassword("");
    const reply = await send<SignInReply>({
      type: "signIn",
      email: email.trim(),
      password: attempt,
    });
    setBusy(false);
    if (!reply.ok) onDone(reply.error);
    else if (reply.twoFactor) onTwoFactor(reply.twoFactor);
    else onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-lg">{t("signIn.title")}</h1>
      <TextField
        label={t("signIn.email")}
        type="email"
        autoComplete="username"
        autoFocus
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <PasswordField
        label={t("signIn.password")}
        showLabel={t("item.show")}
        hideLabel={t("item.hide")}
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error ? (
        <Banner tone="error">
          <p>{errorMessage(error)}</p>
          {error === "two_factor_setup_required" ? (
            <Button
              size="sm"
              className="mt-2"
              onClick={() => void chrome.tabs.create({ url: `${serverUrl}/login` })}
            >
              {t("vault.web")}
            </Button>
          ) : null}
        </Banner>
      ) : null}
      <Button type="submit" variant="primary" loading={busy}>
        {t("signIn.submit")}
      </Button>
    </form>
  );
}
