import { createBrowserRouter, Navigate } from "react-router";
import { t } from "../i18n/t";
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
            { path: "/login", element: <Placeholder title={t("auth.login.title")} /> },
            { path: "/register", element: <Placeholder title={t("auth.register.title")} /> },
          ],
        },
        {
          element: <RequirePendingSignIn />,
          children: [
            { path: "/login/2fa", element: <Placeholder title={t("auth.twoFactor.title")} /> },
          ],
        },
        {
          element: <RequireLocked />,
          children: [{ path: "/unlock", element: <Placeholder title={t("auth.unlock.title")} /> }],
        },
        {
          element: <RequireUnlocked />,
          children: [
            {
              element: <AppShell />,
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
