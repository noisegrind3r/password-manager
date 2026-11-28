import type { InstanceSettings } from "@pm/api";
import { Banner, Spinner, Switch } from "@pm/ui";
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { useVaultStore } from "../../vault/VaultProvider";
import { ReauthCancelledError, useReauth } from "../settings/reauth";
import { adminErrorMessage } from "./admin-error";

export function AdminSettings() {
  const store = useVaultStore();
  const reauth = useReauth();
  const [settings, setSettings] = useState<InstanceSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    store.api
      .getInstanceSettings()
      .then((value) => {
        if (mounted.current) setSettings(value);
      })
      .catch((caught: unknown) => {
        if (mounted.current) setError(adminErrorMessage(caught));
      });
    return () => {
      mounted.current = false;
    };
  }, [store]);

  async function change(require2fa: boolean) {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      const next = { registrationMode: settings.registrationMode, require2fa };
      const saved = await reauth(() => store.api.updateInstanceSettings(next));
      if (mounted.current) setSettings(saved);
    } catch (caught) {
      if (mounted.current && !(caught instanceof ReauthCancelledError)) {
        setError(adminErrorMessage(caught));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="admin-settings-title">
      <h2 id="admin-settings-title" className="font-medium text-lg">
        {t("admin.settings")}
      </h2>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {settings === null && !error ? <Spinner /> : null}
      {settings ? (
        <div className="flex flex-col gap-2">
          <Switch
            label={t("admin.settings.require2fa")}
            checked={settings.require2fa}
            disabled={busy}
            onCheckedChange={(value) => void change(value)}
          />
          <p className="text-muted text-sm">{t("admin.settings.require2faHint")}</p>
        </div>
      ) : null}
    </section>
  );
}
