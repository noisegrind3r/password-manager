import { Banner, Button } from "@pm/ui";
import { Outlet, useNavigate } from "react-router";
import { t } from "../i18n/t";
import { useAccount } from "../vault/use-account";
import { useVault } from "../vault/VaultProvider";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const snapshot = useVault();
  const navigate = useNavigate();
  const { account } = useAccount();
  const needs2fa =
    account !== null && !account.twoFactor.totp && account.twoFactor.webauthn.length === 0;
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
        {needs2fa ? (
          <Banner
            tone="warning"
            className="m-4"
            action={
              <Button size="sm" onClick={() => navigate("/settings/security")}>
                {t("banner.setup2faAction")}
              </Button>
            }
          >
            {t("banner.setup2fa")}
          </Banner>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}
