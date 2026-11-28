import { NavLink, Outlet } from "react-router";
import { t } from "../../i18n/t";

const LINK =
  "rounded-md px-3 py-2 text-sm text-fg hover:bg-surface-2 aria-[current=page]:bg-surface-2 aria-[current=page]:font-medium";

export function AdminLayout() {
  return (
    <div className="flex flex-col gap-4 p-4">
      <h1 className="font-semibold text-xl">{t("admin.title")}</h1>
      <nav aria-label={t("admin.nav")} className="flex flex-wrap gap-1">
        <NavLink to="/admin/users" className={LINK}>
          {t("admin.users")}
        </NavLink>
        <NavLink to="/admin/invites" className={LINK}>
          {t("admin.invites")}
        </NavLink>
        <NavLink to="/admin/settings" className={LINK}>
          {t("admin.settings")}
        </NavLink>
      </nav>
      <div className="max-w-4xl">
        <Outlet />
      </div>
    </div>
  );
}
