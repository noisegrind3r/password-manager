import type { VaultStore } from "@pm/client";
import { ToastProvider } from "@pm/ui";
import { RouterProvider } from "react-router";
import { t } from "../i18n/t";
import { SignInFlowProvider } from "../vault/sign-in-flow";
import { VaultProvider } from "../vault/VaultProvider";
import { createRouter } from "./router";

const router = createRouter();

export function App({ store }: { store: VaultStore }) {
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
