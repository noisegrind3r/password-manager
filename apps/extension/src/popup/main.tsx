import "./index.css";
import { initCrypto } from "@pm/crypto";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { followSystemTheme } from "../shared/theme";
import { App } from "./App";

/** `popup.html?tab=<id>`: E2E opens the popup as a tab, so the page to act on is passed in. */
function tabFromQuery(): number | undefined {
  const raw = new URLSearchParams(window.location.search).get("tab");
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  return Number(raw);
}

followSystemTheme();
const root = document.getElementById("root");
if (root) {
  const render = () =>
    createRoot(root).render(
      <StrictMode>
        <App tabId={tabFromQuery()} />
      </StrictMode>,
    );
  // the generator draws its randomness from libsodium; the rest of the popup works without it
  initCrypto().then(render, render);
}
