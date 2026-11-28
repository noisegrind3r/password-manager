import type { SecurityEventInfo } from "@pm/api";
import { Banner, Spinner } from "@pm/ui";
import { useEffect, useState } from "react";
import { ru } from "../../i18n/ru";
import { type MessageKey, t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVaultStore } from "../../vault/VaultProvider";
import { formatDate } from "./format";

function eventLabel(type: string): string {
  const key = `event.${type}`;
  return key in ru ? t(key as MessageKey) : type;
}

function shortAgent(agent: string | null): string {
  if (!agent) return "";
  if (/Edg\//.test(agent)) return "Edge";
  if (/OPR\/|Opera/.test(agent)) return "Opera";
  if (/Firefox\//.test(agent)) return "Firefox";
  if (/Chrome\/|Chromium\//.test(agent)) return "Chrome";
  if (/Safari\//.test(agent)) return "Safari";
  return agent.slice(0, 40);
}

export function EventsSettings() {
  const store = useVaultStore();
  const [events, setEvents] = useState<SecurityEventInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    store.api.events(100).then(
      (value) => {
        if (active) setEvents(value);
      },
      (caught) => {
        if (active) setError(errorMessage(caught));
      },
    );
    return () => {
      active = false;
    };
  }, [store]);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="events-title">
      <h2 id="events-title" className="font-medium text-lg">
        {t("events.title")}
      </h2>
      {error ? <Banner tone="warning">{error}</Banner> : null}
      {events === null && !error ? <Spinner /> : null}
      {events?.length === 0 ? <p className="text-muted text-sm">{t("events.empty")}</p> : null}
      {events?.length ? (
        // biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver
        <ul role="list" aria-label={t("events.title")} className="flex flex-col gap-3">
          {events.map((event, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: events have no id and the list is static
            <li key={index}>
              <p>{eventLabel(event.type)}</p>
              <p className="text-muted text-xs">
                {[formatDate(event.createdAt), event.ip, shortAgent(event.userAgent)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
