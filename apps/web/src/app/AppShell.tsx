import { Banner } from "@pm/ui";
import { Outlet } from "react-router";
import { t } from "../i18n/t";
import { useVault } from "../vault/VaultProvider";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const snapshot = useVault();
  const offline = snapshot.state === "unlocked" && !snapshot.online;
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="no-print border-border border-b md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <Sidebar />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {offline ? (
          <Banner tone="warning" className="m-4">
            {t("banner.offline")}
          </Banner>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}
