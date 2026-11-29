import { Banner, Button, ConfirmDialog, Spinner, TextField } from "@pm/ui";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import type { ErrorCode } from "../shared/messages";
import { send } from "../shared/send";

type Settings = {
  serverUrl: string | null;
  email: string | null;
  lockTimeoutMinutes: number | null;
};
/** chrome.idle.setDetectionInterval accepts at most 4 hours. */
const MAX_LOCK_MINUTES = 240;

type SettingsReply = ({ ok: true } & Settings) | { ok: false; error: ErrorCode };

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [url, setUrl] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<ErrorCode | null>(null);

  const load = useCallback(async (prefill: boolean) => {
    const reply = (await send<SettingsReply>({ type: "getSettings" })) as SettingsReply;
    if (!reply.ok) {
      setError(reply.error);
      return;
    }
    setSettings(reply);
    if (prefill) setUrl(reply.serverUrl ?? "");
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  async function save() {
    setError(null);
    setSaved(false);
    const reply = await send<{ ok: true }>({ type: "setServer", url });
    if (!reply.ok) {
      setError(reply.error);
      throw new Error(reply.error); // keeps the confirm dialog open
    }
    setSaved(true);
    await load(true);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (settings?.email) setConfirming(true);
    else void save().catch(() => {});
  }

  async function signOut() {
    await send({ type: "signOut" });
    setSaved(false);
    await load(false);
  }

  if (!settings) {
    return error ? (
      <Banner tone="error" className="m-6">
        {errorMessage(error)}
      </Banner>
    ) : (
      <div className="p-6">
        <Spinner />
      </div>
    );
  }

  return (
    <main className="mx-auto flex max-w-lg flex-col gap-6 p-6">
      <h1 className="font-semibold text-xl">{t("options.title")}</h1>

      <form onSubmit={submit} className="flex flex-col gap-3">
        <TextField
          label={t("options.server")}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        {error && !confirming ? <Banner tone="error">{errorMessage(error)}</Banner> : null}
        {saved ? <Banner tone="info">{t("options.saved")}</Banner> : null}
        <Button type="submit" variant="primary" className="self-start">
          {t("options.save")}
        </Button>
      </form>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("options.changeConfirmTitle")}
        description={t("options.changeConfirmText")}
        confirmLabel={t("options.save")}
        cancelLabel={t("twoFactor.cancel")}
        danger
        error={confirming && error ? errorMessage(error) : null}
        onConfirm={save}
      />

      {settings.email ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-semibold text-lg">{t("options.account")}</h2>
          <p className="text-sm">{settings.email}</p>
          {settings.lockTimeoutMinutes !== null ? (
            <p className="text-sm">
              {t("options.lockTimeout", {
                minutes: Math.min(settings.lockTimeoutMinutes, MAX_LOCK_MINUTES),
              })}
              {settings.lockTimeoutMinutes > MAX_LOCK_MINUTES
                ? `. ${t("options.lockTimeoutCapped")}`
                : ""}{" "}
              <a
                href={`${settings.serverUrl}/settings/account`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
              >
                {t("options.lockTimeoutEdit")}
              </a>
            </p>
          ) : null}
          <Button onClick={() => void signOut()} className="self-start">
            {t("options.signOut")}
          </Button>
        </section>
      ) : null}
    </main>
  );
}
