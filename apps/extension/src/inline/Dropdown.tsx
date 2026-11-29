import { Banner, Button } from "@pm/ui";
import { useState } from "react";
import type { InlineContext, InlineRow } from "../background/controller";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import { send } from "../shared/send";
import { GeneratorPanel } from "./GeneratorPanel";

function Group({
  title,
  rows,
  onPick,
}: {
  title: string;
  rows: InlineRow[];
  onPick: (id: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section>
      <h2 className="px-3 pt-2 font-medium text-muted text-xs">{title}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onPick(row.id)}
              className="flex w-full min-w-0 flex-col px-3 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="truncate font-medium text-sm">{row.name}</span>
              {row.username ? (
                <span className="truncate text-muted text-xs">{row.username}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Dropdown({
  nonce,
  context,
  guard,
}: {
  nonce: string;
  context: InlineContext;
  guard: () => boolean;
}) {
  const [error, setError] = useState<string | null>(null);

  async function unlock() {
    const reply = await send<{ ok: true; opened: boolean }>({ type: "inlineUnlock", nonce });
    if (!reply.ok) setError(errorMessage(reply.error));
  }

  async function fill(id: string) {
    if (!guard()) return;
    const reply = await send<{ ok: true }>({ type: "inlineFill", nonce, id });
    if (!reply.ok) setError(errorMessage(reply.error));
  }

  if (context.state !== "unlocked" || !("groups" in context)) {
    return (
      <div className="p-2">
        <Button className="w-full" onClick={() => void unlock()}>
          {t("inline.unlock")}
        </Button>
        {error ? <p className="pt-1 text-danger text-xs">{error}</p> : null}
      </div>
    );
  }

  const { thisSite, sameDomain } = context.groups;
  return (
    <div>
      {context.kind === "newPassword" ? (
        <GeneratorPanel nonce={nonce} online={context.online} guard={guard} />
      ) : null}
      <Group title={t("inline.thisSite")} rows={thisSite} onPick={(id) => void fill(id)} />
      <Group
        title={t("inline.sameDomain", { domain: context.domain ?? "" })}
        rows={sameDomain}
        onPick={(id) => void fill(id)}
      />
      {thisSite.length === 0 && sameDomain.length === 0 ? (
        <p className="p-3 text-muted text-sm">{t("inline.none")}</p>
      ) : null}
      {error ? (
        <Banner tone="error" className="m-2">
          {error}
        </Banner>
      ) : null}
    </div>
  );
}
