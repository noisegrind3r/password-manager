import { Button, ConfirmDialog, TextField } from "@pm/ui";
import QRCode from "qrcode";
import { type FormEvent, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVaultStore } from "../../vault/VaultProvider";
import { ReauthCancelledError, useReauth } from "./reauth";

type Setup = { secret: string; qr: string };

/** The secret and QR code exist only in this component's state while the setup is shown. */
export function TotpSection({
  enabled,
  onCodes,
  onChanged,
}: {
  enabled: boolean;
  onCodes: (codes: string[]) => void;
  onChanged: () => Promise<void>;
}) {
  const store = useVaultStore();
  const reauth = useReauth();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDisable, setConfirmingDisable] = useState(false);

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

  const connect = () =>
    run(async () => {
      const response = await reauth(() => store.api.totpSetup());
      const svg = await QRCode.toString(response.otpauthUri, { type: "svg" });
      setSetup({
        secret: response.secret,
        qr: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
      });
      setCode("");
    });

  const disable = () =>
    run(async () => {
      await reauth(() => store.api.totpDisable());
      await onChanged();
    });

  function confirm(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const response = await reauth(() => store.api.totpConfirm(code.trim()));
      setSetup(null);
      setCode("");
      await onChanged();
      if (response.recoveryCodes?.length) onCodes(response.recoveryCodes);
    });
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="security-totp">
      <h2 id="security-totp" className="font-medium text-lg">
        {t("security.totp")}
      </h2>
      {enabled ? (
        <div className="flex items-center gap-4">
          <p>{t("security.totp.on")}</p>
          <Button variant="danger" loading={busy} onClick={() => setConfirmingDisable(true)}>
            {t("security.totp.disable")}
          </Button>
          <ConfirmDialog
            open={confirmingDisable}
            onOpenChange={setConfirmingDisable}
            title={t("security.totp.disableTitle")}
            description={t("security.totp.disableText")}
            confirmLabel={t("security.totp.disable")}
            cancelLabel={t("common.cancel")}
            danger
            onConfirm={disable}
          />
        </div>
      ) : setup ? (
        <form onSubmit={confirm} className="flex flex-col gap-4">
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
          <div>
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={busy}>
                {t("security.totp.confirm")}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSetup(null);
                  setCode("");
                  setError(null);
                }}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <div>
          <Button variant="primary" loading={busy} onClick={() => void connect()}>
            {t("security.totp.connect")}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}
