import type { VaultStore } from "@pm/client";
import { ToastProvider } from "@pm/ui";
import { useState } from "react";
import { RouterProvider } from "react-router";
import { t } from "../i18n/t";
import { SignInFlowProvider } from "../vault/sign-in-flow";
import { VaultProvider } from "../vault/VaultProvider";
import { createRouter } from "./router";

export function App({ store }: { store: VaultStore }) {
  const [router] = useState(createRouter);
  return (
    <VaultProvider store={store}>
      <SignInFlowProvider>
        <ToastProvider label={t("toast.label")}>
          <RouterProvider router={router} />
        </ToastProvider>
      </SignInFlowProvider>
    </VaultProvider>
  );
}
