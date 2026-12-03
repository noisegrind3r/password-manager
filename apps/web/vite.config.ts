import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = process.env.PM_API_URL ?? "http://127.0.0.1:8080";

/** Enforced on the built app (vite preview, then Caddy in stage 5). Dev injects <style>, so no CSP there. */
/** Also in deploy/caddy/Caddyfile; deploy/test/roundtrip.sh checks Caddy sends exactly this. */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' https://api.pwnedpasswords.com",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: "es2022" },
  server: { port: 5173, strictPort: true, proxy: { "/api": API } },
  preview: { port: 4173, strictPort: true, headers: SECURITY_HEADERS, proxy: { "/api": API } },
});
