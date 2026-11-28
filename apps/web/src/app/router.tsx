import { createBrowserRouter, Navigate } from "react-router";
import { LoginPage } from "../features/auth/LoginPage";
import { RegisterPage } from "../features/auth/RegisterPage";
import { TwoFactorPage } from "../features/auth/TwoFactorPage";
import { UnlockPage } from "../features/auth/UnlockPage";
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
                  <AppShell />
                </AccountProvider>
              ),
              children: [
                { path: "/vault", element: <Placeholder title={t("vault.title")} /> },
                { path: "/vault/favorites", element: <Placeholder title={t("nav.favorites")} /> },
                {
                  path: "/vault/folder/:folderId",
                  element: <Placeholder title={t("vault.title")} />,
                },
                { path: "/vault/trash", element: <Placeholder title={t("nav.trash")} /> },
                { path: "/audit", element: <Placeholder title={t("audit.title")} /> },
                { path: "/settings/*", element: <Placeholder title={t("settings.title")} /> },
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
