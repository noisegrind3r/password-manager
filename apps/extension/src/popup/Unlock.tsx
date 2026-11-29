import { Banner, Button, PasswordField } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { t } from "../i18n/t";
import type { ErrorCode } from "../shared/messages";
import { send } from "../shared/send";
import { errorMessage } from "./errors";

export function Unlock({ email, onDone }: { email: string | null; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const attempt = password;
    setPassword("");
    const reply = await send<{ ok: true }>({ type: "unlock", password: attempt });
    setBusy(false);
    if (reply.ok) onDone();
    else setError(reply.error);
  }

  async function signOut() {
    await send({ type: "signOut" });
    onDone();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-lg">{t("unlock.title")}</h1>
      {email ? <p className="text-muted text-sm">{email}</p> : null}
      <PasswordField
        label={t("signIn.password")}
        showLabel={t("item.show")}
        hideLabel={t("item.hide")}
        autoFocus
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
      <Button type="submit" variant="primary" loading={busy}>
        {t("unlock.submit")}
      </Button>
      <Button variant="ghost" onClick={() => void signOut()}>
        {t("unlock.signOut")}
      </Button>
    </form>
  );
}
