import "./index.css";
import { initCrypto } from "@pm/crypto";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { send } from "../shared/send";
import { followSystemTheme } from "../shared/theme";
import { App } from "./App";

/** The session nonce arrives in the URL hash; an empty or malformed one renders nothing. */
const nonce = window.location.hash.slice(1);
const root = document.getElementById("root");
if (root && /^[A-Za-z0-9_-]{22}$/.test(nonce)) {
  followSystemTheme();
  // the generator draws its randomness from libsodium, which must be loaded first; without it
  // the frame shows nothing and asks to be closed
  initCrypto().then(
    () =>
      createRoot(root).render(
        <StrictMode>
          <App nonce={nonce} />
        </StrictMode>,
      ),
    () => void send({ type: "inlineClose", nonce }),
  );
}
