import { Link } from "react-router";
import { t } from "../../i18n/t";

export type AuditEntry = { id: string; name: string };

export function AuditSection({
  id,
  title,
  entries,
}: {
  id: string;
  title: string;
  entries: readonly AuditEntry[];
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="font-semibold text-lg">
        {`${title} (${entries.length})`}
      </h2>
      {entries.length === 0 ? (
        <p className="text-muted text-sm">{t("audit.none")}</p>
      ) : (
        // biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver
        <ul role="list" className="flex flex-col gap-1">
          {entries.map((entry) => (
            <li key={entry.id}>
              <Link
                to={`/vault?item=${encodeURIComponent(entry.id)}`}
                className="text-accent underline"
              >
                {entry.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
