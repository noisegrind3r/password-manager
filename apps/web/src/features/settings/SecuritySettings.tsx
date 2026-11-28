import { Button, ConfirmDialog } from "@pm/ui";
import { useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useAccount } from "../../vault/use-account";
import { useVaultStore } from "../../vault/VaultProvider";
import { KeysSection } from "./KeysSection";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog";
import { ReauthCancelledError, useReauth } from "./reauth";
import { TotpSection } from "./TotpSection";

function RecoverySection({
  remaining,
  onCodes,
  onChanged,
}: {
  remaining: number;
  onCodes: (codes: string[]) => void;
  onChanged: () => Promise<void>;
}) {
  const store = useVaultStore();
  const reauth = useReauth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function regenerate() {
    setBusy(true);
    setError(null);
    try {
      const response = await reauth(() => store.api.regenerateRecoveryCodes());
      await onChanged();
      if (response.recoveryCodes.length > 0) onCodes(response.recoveryCodes);
    } catch (caught) {
      if (!(caught instanceof ReauthCancelledError)) setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="security-recovery">
      <h2 id="security-recovery" className="font-medium text-lg">
        {t("security.recovery")}
      </h2>
      <p>{t("security.recovery.remaining", { n: remaining })}</p>
      <div>
        <Button loading={busy} onClick={() => setConfirming(true)}>
          {t("security.recovery.regenerate")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("security.recovery.regenerateTitle")}
        description={t("security.recovery.regenerateText")}
        confirmLabel={t("security.recovery.regenerate")}
        cancelLabel={t("common.cancel")}
        onConfirm={regenerate}
      />
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function SecuritySettings() {
  const { account, error, reload } = useAccount();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (!account) {
    if (!error) return null;
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
        <Button onClick={() => void reload()}>{t("security.retry")}</Button>
      </div>
    );
  }
  const { twoFactor } = account;
  return (
    <div className="flex flex-col gap-8">
      <TotpSection enabled={twoFactor.totp} onCodes={setCodes} onChanged={reload} />
      <KeysSection keys={twoFactor.webauthn} onCodes={setCodes} onChanged={reload} />
      <RecoverySection
        remaining={twoFactor.recoveryCodesRemaining}
        onCodes={setCodes}
        onChanged={reload}
      />
      <RecoveryCodesDialog codes={codes} onClose={() => setCodes(null)} />
    </div>
  );
}
