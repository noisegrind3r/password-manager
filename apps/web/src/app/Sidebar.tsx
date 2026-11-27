import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@pm/ui";
import { Lock, LogOut, Palette } from "lucide-react";
import { NavLink } from "react-router";
import { t } from "../i18n/t";
import { setTheme } from "../lib/theme";
import { useVault, useVaultStore } from "../vault/VaultProvider";

const LINK =
  "block rounded-md px-3 py-2 text-sm text-fg hover:bg-surface-2 aria-[current=page]:bg-surface-2 aria-[current=page]:font-medium";

export function Sidebar() {
  const store = useVaultStore();
  const snapshot = useVault();
  const admin = snapshot.state === "unlocked" && snapshot.role === "admin";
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
      <NavLink to="/audit" className={LINK}>
        {t("nav.audit")}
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
    </nav>
  );
}
