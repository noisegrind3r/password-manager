import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { followSystemTheme } from "../shared/theme";
import { App } from "./App";

/** The session nonce arrives in the URL hash; an empty or malformed one renders nothing. */
const nonce = window.location.hash.slice(1);
const root = document.getElementById("root");
if (root && /^[A-Za-z0-9_-]{22}$/.test(nonce)) {
  followSystemTheme();
  createRoot(root).render(
    <StrictMode>
      <App nonce={nonce} />
    </StrictMode>,
  );
}
