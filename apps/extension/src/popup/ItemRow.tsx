import { IconButton } from "@pm/ui";
import type { FillOutcome, ListItem } from "../background/controller";
import { t } from "../i18n/t";
import { errorMessage } from "./errors";
import { FillIcon, KeyIcon, UserIcon } from "./icons";
import type { Notify, Rpc } from "./rpc";

export function ItemRow({
  item,
  fillable,
  tabId,
  rpc,
  notify,
  onOpen,
}: {
  item: ListItem;
  fillable: boolean;
  tabId: number | null;
  rpc: Rpc;
  notify: Notify;
  onOpen: (id: string) => void;
}) {
  async function copy(field: "username" | "password") {
    const reply = await rpc<{ ok: true }>({ type: "copyField", id: item.id, field });
    notify(reply.ok ? t("vault.copied") : errorMessage(reply.error));
  }

  async function fill() {
    if (tabId === null) return;
    const reply = await rpc<FillOutcome>({ type: "fill", id: item.id, tabId });
    if (!reply.ok) {
      notify(errorMessage(reply.error));
      return;
    }
    notify(
      reply.totpCopied ? `${t("vault.filled")} · ${t("vault.totpCopied")}` : t("vault.filled"),
    );
  }

  return (
    <li className="flex items-center gap-1 rounded-md hover:bg-surface-2">
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className="flex min-w-0 flex-1 flex-col px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="truncate font-medium text-sm">{item.name}</span>
        {item.username ? (
          <span className="truncate text-muted text-xs">{item.username}</span>
        ) : null}
      </button>
      {item.type === "login" && fillable && tabId !== null ? (
        <IconButton label={t("vault.fill")} onClick={() => void fill()}>
          <FillIcon />
        </IconButton>
      ) : null}
      {item.username ? (
        <IconButton label={t("vault.copyUsername")} onClick={() => void copy("username")}>
          <UserIcon />
        </IconButton>
      ) : null}
      {item.hasPassword ? (
        <IconButton label={t("vault.copyPassword")} onClick={() => void copy("password")}>
          <KeyIcon />
        </IconButton>
      ) : null}
    </li>
  );
}
