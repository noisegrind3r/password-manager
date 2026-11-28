import type { SessionInfo } from "@pm/api";
import { Banner, Button, Spinner, useToast } from "@pm/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVaultStore } from "../../vault/VaultProvider";
import { formatDate } from "./format";

export function DevicesSettings() {
  const store = useVaultStore();
  const toast = useToast();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const value = await store.api.sessions();
      if (!mounted.current) return;
      setSessions(value);
      setError(null);
    } catch (caught) {
      if (mounted.current) setError(errorMessage(caught));
    }
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  async function revoke(id: string) {
    setRevoking(id);
    try {
      await store.api.revokeSession(id);
      toast(t("devices.revoked"), "success");
      await load();
    } catch (caught) {
      toast(errorMessage(caught), "error");
    } finally {
      if (mounted.current) setRevoking(null);
    }
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="devices-title">
      <h2 id="devices-title" className="font-medium text-lg">
        {t("devices.title")}
      </h2>
      {error ? <Banner tone="warning">{error}</Banner> : null}
      {sessions === null && !error ? <Spinner /> : null}
      {sessions ? (
        // biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver
        <ul role="list" aria-label={t("devices.title")} className="flex flex-col gap-3">
          {sessions.map((session) => (
            <li key={session.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate">
                  {session.deviceName}{" "}
                  <span className="text-muted text-sm">
                    ({t(`devices.type.${session.deviceType}`)})
                  </span>
                </p>
                <p className="text-muted text-xs">
                  {t("devices.lastActive", { date: formatDate(session.lastUsedAt) })}
                </p>
                {session.current ? (
                  <p className="font-medium text-accent text-xs">{t("devices.current")}</p>
                ) : null}
              </div>
              {session.current ? null : (
                <Button
                  size="sm"
                  loading={revoking === session.id}
                  disabled={revoking !== null}
                  onClick={() => void revoke(session.id)}
                >
                  {t("devices.revoke")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
