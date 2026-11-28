import type { WebauthnCredentialInfo } from "@pm/api";
import { Button, ConfirmDialog, TextField } from "@pm/ui";
import { startRegistration } from "@simplewebauthn/browser";
import { type FormEvent, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVaultStore } from "../../vault/VaultProvider";
import { formatDate } from "./format";
import { ReauthCancelledError, useReauth } from "./reauth";

type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];

export function KeysSection({
  keys,
  onCodes,
  onChanged,
}: {
  keys: WebauthnCredentialInfo[];
  onCodes: (codes: string[]) => void;
  onChanged: () => Promise<void>;
}) {
  const store = useVaultStore();
  const reauth = useReauth();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<WebauthnCredentialInfo | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (caught) {
      if (!(caught instanceof ReauthCancelledError)) setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  // the browser prompt starts from the submit handler's own async chain (user gesture)
  function add(event: FormEvent) {
    event.preventDefault();
    const label = name.trim();
    if (!label) return;
    void run(async () => {
      const optionsJSON = await reauth(() => store.api.webauthnOptions());
      let response: Awaited<ReturnType<typeof startRegistration>>;
      try {
        response = await startRegistration({ optionsJSON: optionsJSON as RegistrationOptions });
      } catch (caught) {
        // the user dismissed the browser prompt: nothing to report
        if (caught instanceof Error && ["NotAllowedError", "AbortError"].includes(caught.name))
          return;
        throw caught;
      }
      const result = await reauth(() =>
        store.api.webauthnVerify(label, response as unknown as Record<string, unknown>),
      );
      setName("");
      await onChanged();
      if (result.recoveryCodes?.length) onCodes(result.recoveryCodes);
    });
  }

  const remove = (key: WebauthnCredentialInfo) =>
    run(async () => {
      await reauth(() => store.api.webauthnDelete(key.id));
      await onChanged();
    });

  return (
    <section className="flex flex-col gap-4" aria-labelledby="security-keys">
      <h2 id="security-keys" className="font-medium text-lg">
        {t("security.keys")}
      </h2>
      {keys.length === 0 ? (
        <p className="text-muted text-sm">{t("security.keys.empty")}</p>
      ) : (
        // biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver
        <ul role="list" aria-label={t("security.keys")} className="flex flex-col gap-2">
          {keys.map((key) => (
            <li key={key.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate">{key.name}</p>
                <p className="text-muted text-xs">
                  {key.lastUsedAt
                    ? t("security.keys.lastUsed", { date: formatDate(key.lastUsedAt) })
                    : t("security.keys.neverUsed")}
                </p>
              </div>
              <Button
                size="sm"
                disabled={busy}
                aria-label={t("security.keys.delete", { name: key.name })}
                onClick={() => setRemoving(key)}
              >
                {t("common.delete")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => {
          if (!next) setRemoving(null);
        }}
        title={t("security.keys.deleteTitle", { label: removing?.name ?? "" })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        danger
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
      <form onSubmit={add} className="flex flex-col gap-4">
        <TextField
          label={t("security.keys.name")}
          maxLength={100}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {t("security.keys.add")}
          </Button>
        </div>
      </form>
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
