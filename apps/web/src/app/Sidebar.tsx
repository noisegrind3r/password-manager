import { Button, IconButton, Menu, MenuContent, MenuItem, MenuTrigger } from "@pm/ui";
import { Lock, LogOut, MoreHorizontal, Palette, Plus } from "lucide-react";
import { useState } from "react";
import { NavLink } from "react-router";
import {
  type FolderDialogState,
  FolderDialogs,
  folderLabel,
} from "../features/vault/FolderDialogs";
import { t } from "../i18n/t";
import { setTheme } from "../lib/theme";
import { useVault, useVaultStore } from "../vault/VaultProvider";

const LINK =
  "block rounded-md px-3 py-2 text-sm text-fg hover:bg-surface-2 aria-[current=page]:bg-surface-2 aria-[current=page]:font-medium";

export function Sidebar() {
  const store = useVaultStore();
  const snapshot = useVault();
  const [dialog, setDialog] = useState<FolderDialogState>(null);
  const admin = snapshot.state === "unlocked" && snapshot.role === "admin";
  const online = snapshot.state === "unlocked" && snapshot.online;
  const folders =
    snapshot.state === "unlocked"
      ? snapshot.folders
          .filter((folder) => folder.deletedAt === null)
          .sort((a, b) => folderLabel(a).localeCompare(folderLabel(b), "ru"))
      : [];
  return (
    <nav aria-label={t("nav.label")} className="flex h-full flex-col gap-1 p-3">
      <NavLink to="/vault" end className={LINK}>
        {t("nav.all")}
      </NavLink>
      <NavLink to="/vault/favorites" className={LINK}>
        {t("nav.favorites")}
      </NavLink>
      <NavLink to="/vault/trash" className={LINK}>
        {t("nav.trash")}
      </NavLink>
      <div className="mt-3 flex items-center justify-between px-3">
        <h2 className="font-medium text-muted text-xs uppercase">{t("folders.title")}</h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={!online}
          onClick={() => setDialog({ kind: "create" })}
        >
          <Plus className="size-4" />
          {t("folders.new")}
        </Button>
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver */}
      <ul role="list" aria-label={t("folders.title")} className="flex flex-col gap-1">
        {folders.map((folder) => (
          <li key={folder.id} className="flex items-center gap-1">
            <NavLink
              to={`/vault/folder/${folder.id}`}
              className={`${LINK} min-w-0 flex-1 truncate`}
            >
              {folderLabel(folder)}
            </NavLink>
            <Menu>
              <MenuTrigger asChild>
                <IconButton
                  label={t("folders.actions", { name: folderLabel(folder) })}
                  disabled={!online}
                >
                  <MoreHorizontal className="size-4" />
                </IconButton>
              </MenuTrigger>
              <MenuContent>
                <MenuItem onSelect={() => setDialog({ kind: "rename", folder })}>
                  {t("folders.rename")}
                </MenuItem>
                <MenuItem onSelect={() => setDialog({ kind: "delete", folder })}>
                  {t("folders.delete")}
                </MenuItem>
              </MenuContent>
            </Menu>
          </li>
        ))}
      </ul>
      <NavLink to="/audit" className={`${LINK} mt-3`}>
        {t("nav.audit")}
      </NavLink>
      <NavLink to="/transfer" className={LINK}>
        {t("nav.transfer")}
      </NavLink>
      <NavLink to="/settings" className={LINK}>
        {t("nav.settings")}
      </NavLink>
      {admin ? (
        <NavLink to="/admin" className={LINK}>
          {t("nav.admin")}
        </NavLink>
      ) : null}
      <div className="mt-auto flex flex-col gap-1">
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="sm" className="justify-start">
              <Palette className="size-4" />
              {t("nav.theme")}
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => setTheme("system")}>{t("theme.system")}</MenuItem>
            <MenuItem onSelect={() => setTheme("light")}>{t("theme.light")}</MenuItem>
            <MenuItem onSelect={() => setTheme("dark")}>{t("theme.dark")}</MenuItem>
          </MenuContent>
        </Menu>
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={() => store.lock("manual")}
        >
          <Lock className="size-4" />
          {t("nav.lock")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="justify-start"
          onClick={() => void store.signOut()}
        >
          <LogOut className="size-4" />
          {t("nav.signOut")}
        </Button>
      </div>
      <FolderDialogs state={dialog} onClose={() => setDialog(null)} />
    </nav>
  );
}
