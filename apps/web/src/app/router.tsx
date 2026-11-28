import { createBrowserRouter, Navigate } from "react-router";
import { AuditPage } from "../features/audit/AuditPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RegisterPage } from "../features/auth/RegisterPage";
import { TwoFactorPage } from "../features/auth/TwoFactorPage";
import { UnlockPage } from "../features/auth/UnlockPage";
import { AccountSettings } from "../features/settings/AccountSettings";
import { DevicesSettings } from "../features/settings/DevicesSettings";
import { EventsSettings } from "../features/settings/EventsSettings";
import { ReauthProvider } from "../features/settings/reauth";
import { SecuritySettings } from "../features/settings/SecuritySettings";
import { SettingsLayout } from "../features/settings/SettingsLayout";
import { VaultPage } from "../features/vault/VaultPage";
import { t } from "../i18n/t";
import { AccountProvider } from "../vault/use-account";
import { AppShell } from "./AppShell";
import {
  RequireAdmin,
  RequireLocked,
  RequirePendingSignIn,
  RequireSignedOut,
  RequireUnlocked,
} from "./guards";
import { Placeholder } from "./Placeholder";
import { RootLayout } from "./RootLayout";

export function createRouter() {
  return createBrowserRouter([
    {
      element: <RootLayout />,
      children: [
        { path: "/", element: <Navigate to="/vault" replace /> },
        {
          element: <RequireSignedOut />,
          children: [
            { path: "/login", element: <LoginPage /> },
            { path: "/register", element: <RegisterPage /> },
          ],
        },
        {
          element: <RequirePendingSignIn />,
          children: [{ path: "/login/2fa", element: <TwoFactorPage /> }],
        },
        {
          element: <RequireLocked />,
          children: [{ path: "/unlock", element: <UnlockPage /> }],
        },
        {
          element: <RequireUnlocked />,
          children: [
            {
              element: (
                <AccountProvider>
                  <ReauthProvider>
                    <AppShell />
                  </ReauthProvider>
                </AccountProvider>
              ),
              children: [
                { path: "/vault", element: <VaultPage view="all" /> },
                { path: "/vault/favorites", element: <VaultPage view="favorites" /> },
                { path: "/vault/folder/:folderId", element: <VaultPage view="folder" /> },
                { path: "/vault/trash", element: <VaultPage view="trash" /> },
                { path: "/audit", element: <AuditPage /> },
                {
                  path: "/settings",
                  element: <SettingsLayout />,
                  children: [
                    { index: true, element: <Navigate to="account" replace /> },
                    { path: "account", element: <AccountSettings /> },
                    { path: "security", element: <SecuritySettings /> },
                    { path: "devices", element: <DevicesSettings /> },
                    { path: "events", element: <EventsSettings /> },
                    { path: "*", element: <Navigate to="/settings/account" replace /> },
                  ],
                },
                {
                  element: <RequireAdmin />,
                  children: [
                    { path: "/admin/*", element: <Placeholder title={t("admin.title")} /> },
                  ],
                },
              ],
            },
          ],
        },
        { path: "*", element: <Navigate to="/" replace /> },
      ],
    },
  ]);
}
