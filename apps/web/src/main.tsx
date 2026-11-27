import "./index.css";
import { initCrypto } from "@pm/crypto";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { applyTheme, getTheme, watchSystemTheme } from "./lib/theme";
import { createAppStore } from "./vault/VaultProvider";

applyTheme(getTheme());
watchSystemTheme();
await initCrypto();

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <App store={createAppStore()} />
  </StrictMode>,
);
