import type { VaultItem } from "@pm/client";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger, TextField } from "@pm/ui";
import { Plus } from "lucide-react";
import { Link } from "react-router";
import { t } from "../../i18n/t";

function itemName(item: VaultItem): string {
  return item.status === "ok" ? item.payload.name : t("vault.corrupt");
}

function itemLogin(item: VaultItem): string {
  return item.status === "ok" && item.payload.type === "login"
    ? (item.payload.login.username ?? "")
    : "";
}

export function ItemList({
  items,
  query,
  onQueryChange,
  selectedId,
  onNew,
}: {
  items: readonly VaultItem[];
  query: string;
  onQueryChange: (query: string) => void;
  selectedId: string | null;
  onNew: (type: "login" | "note") => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-end gap-2">
        <TextField
          label={t("vault.search")}
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          className="min-w-0 flex-1"
        />
        <Menu>
          <MenuTrigger asChild>
            <Button variant="primary">
              <Plus className="size-4" />
              {t("vault.new")}
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => onNew("login")}>{t("vault.newLogin")}</MenuItem>
            <MenuItem onSelect={() => onNew("note")}>{t("vault.newNote")}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {items.length === 0 ? (
        <p className="text-muted text-sm">
          {query.trim() === "" ? t("vault.empty") : t("vault.noMatches")}
        </p>
      ) : (
        <ul aria-label={t("vault.listLabel")} className="flex flex-col gap-1 overflow-auto">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                to={{ search: `?item=${encodeURIComponent(item.id)}` }}
                aria-current={item.id === selectedId ? "true" : undefined}
                className="block rounded-md px-3 py-2 hover:bg-surface-2 aria-[current=true]:bg-surface-2"
              >
                <span className="block font-medium text-sm">{itemName(item)}</span>
                <span className="block text-muted text-xs">{itemLogin(item)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
