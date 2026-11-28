import { Button } from "@pm/ui";
import { useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { AuthLayout } from "./AuthLayout";

export function EmergencySheet({
  email,
  onContinue,
}: {
  email: string;
  onContinue: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function proceed() {
    setBusy(true);
    setError(null);
    try {
      await onContinue();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={t("auth.sheet.title")}>
      <dl className="flex flex-col gap-2 text-sm">
        <div>
          <dt className="text-muted">{t("auth.sheet.email")}</dt>
          <dd className="break-all font-mono">{email}</dd>
        </div>
        <div>
          <dt className="text-muted">{t("auth.sheet.server")}</dt>
          <dd className="font-mono">{window.location.origin}</dd>
        </div>
      </dl>
      <p className="font-mono text-sm">{t("auth.sheet.password")}</p>
      <p className="text-sm">{t("auth.sheet.warning")}</p>
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div className="no-print flex gap-2">
        <Button onClick={() => window.print()}>{t("auth.sheet.print")}</Button>
        <Button variant="primary" loading={busy} onClick={() => void proceed()}>
          {t("auth.sheet.continue")}
        </Button>
      </div>
    </AuthLayout>
  );
}
