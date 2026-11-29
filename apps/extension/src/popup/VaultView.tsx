import { Button, TextField } from "@pm/ui";
import { useMemo, useState } from "react";
import type { ListItem, PopupState } from "../background/controller";
import { t } from "../i18n/t";
import { Generator } from "./Generator";
import { ItemDetail } from "./ItemDetail";
import { ItemRow } from "./ItemRow";
import type { Notify, Rpc } from "./rpc";

type Unlocked = Extract<PopupState, { view: "unlocked" }>;

function Section({
  title,
  items,
  state,
  rpc,
  notify,
  onOpen,
}: {
  title: string;
  items: ListItem[];
  state: Unlocked;
  rpc: Rpc;
  notify: Notify;
  onOpen: (id: string) => void;
}) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 font-medium text-muted text-xs uppercase tracking-wide">{title}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver */}
      <ul role="list" aria-label={title} className="flex flex-col">
        {items.map((item) => (
          <ItemRow
            key={item.id}
            item={item}
            fillable={state.fillable}
            tabId={state.tabId}
            rpc={rpc}
            notify={notify}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </section>
  );
}

function matches(item: ListItem, query: string): boolean {
  const needle = query.toLocaleLowerCase();
  return [item.name, item.username ?? "", ...item.uris].some((text) =>
    text.toLocaleLowerCase().includes(needle),
  );
}

export function VaultView({
  state,
  rpc,
  onLock,
}: {
  state: Unlocked;
  rpc: Rpc;
  onLock: () => void;
}) {
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showGenerator, setShowGenerator] = useState(false);
  const [status, setStatus] = useState("");

  const byId = useMemo(() => new Map(state.items.map((item) => [item.id, item])), [state.items]);
  const pick = (ids: string[]) =>
    ids.flatMap((id) => {
      const item = byId.get(id);
      return item ? [item] : [];
    });

  const search = query.trim();
  const thisSite = pick(state.matches.thisSite);
  const sameDomain = pick(state.matches.sameDomain);
  const found = search ? state.items.filter((item) => matches(item, search)) : [];
  const shown = (items: ListItem[], title: string) =>
    items.length > 0 ? (
      <Section
        title={title}
        items={items}
        state={state}
        rpc={rpc}
        notify={setStatus}
        onOpen={setOpenId}
      />
    ) : null;

  return (
    <div className="flex min-h-[560px] flex-col">
      <div className="flex flex-1 flex-col gap-3 p-3">
        {state.online ? null : (
          // not a live region: the one role="status" line is the result of the last action
          <p className="rounded-md border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
            {t("vault.offline")}
          </p>
        )}
        {openId ? (
          <ItemDetail
            id={openId}
            serverUrl={state.serverUrl}
            rpc={rpc}
            notify={setStatus}
            onBack={() => setOpenId(null)}
          />
        ) : (
          <>
            <TextField
              label={t("vault.search")}
              type="search"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {state.items.length === 0 ? (
              <p className="text-muted text-sm">{t("vault.empty")}</p>
            ) : search ? (
              found.length > 0 ? (
                shown(found, t("vault.all"))
              ) : (
                <p className="text-muted text-sm">{t("vault.nothingFound")}</p>
              )
            ) : (
              <>
                {shown(thisSite, t("vault.thisSite"))}
                {shown(sameDomain, t("vault.sameDomain", { domain: state.matches.domain ?? "" }))}
                {shown(state.items, t("vault.all"))}
              </>
            )}
          </>
        )}
        <p role="status" className="min-h-5 text-sm">
          {status}
        </p>
      </div>
      {showGenerator ? <Generator rpc={rpc} notify={setStatus} /> : null}
      <footer className="flex flex-wrap gap-2 border-border border-t p-3">
        <Button size="sm" aria-pressed={showGenerator} onClick={() => setShowGenerator((v) => !v)}>
          {t("vault.generator")}
        </Button>
        <Button size="sm" onClick={onLock}>
          {t("vault.lock")}
        </Button>
        <Button
          size="sm"
          onClick={() => void chrome.tabs.create({ url: `${state.serverUrl}/vault` })}
        >
          {t("vault.web")}
        </Button>
        <Button size="sm" onClick={() => void chrome.runtime.openOptionsPage()}>
          {t("vault.settings")}
        </Button>
      </footer>
    </div>
  );
}
