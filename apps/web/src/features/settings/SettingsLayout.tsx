import { NavLink, Outlet } from "react-router";
import { t } from "../../i18n/t";

const LINK =
  "rounded-md px-3 py-2 text-sm text-fg hover:bg-surface-2 aria-[current=page]:bg-surface-2 aria-[current=page]:font-medium";

export function SettingsLayout() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-xl">{t("settings.title")}</h1>
      <nav aria-label={t("settings.nav")} className="flex flex-wrap gap-1">
        <NavLink to="/settings/account" className={LINK}>
          {t("settings.account")}
        </NavLink>
        <NavLink to="/settings/security" className={LINK}>
          {t("settings.security")}
        </NavLink>
        <NavLink to="/settings/devices" className={LINK}>
          {t("settings.devices")}
        </NavLink>
        <NavLink to="/settings/events" className={LINK}>
          {t("settings.events")}
        </NavLink>
      </nav>
      <div className="max-w-2xl">
        <Outlet />
      </div>
    </div>
  );
}
