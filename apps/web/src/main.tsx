import "./index.css";
import { initCrypto } from "@pm/crypto";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { t } from "./i18n/t";
import { applyTheme, getTheme, watchSystemTheme } from "./lib/theme";
import { createAppStore } from "./vault/VaultProvider";

applyTheme(getTheme());
watchSystemTheme();
const root = document.getElementById("root");
if (!root) throw new Error("missing #root");

let cryptoReady = true;
try {
  await initCrypto();
} catch {
  cryptoReady = false;
}

if (cryptoReady) {
  createRoot(root).render(
    <StrictMode>
      <App store={createAppStore()} />
    </StrictMode>,
  );
} else {
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.className = "p-6 text-fg";
  message.textContent = t("boot.cryptoFailed");
  root.replaceChildren(message);
}
