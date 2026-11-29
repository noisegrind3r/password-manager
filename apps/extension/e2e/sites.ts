import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { Socket } from "node:net";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { API_PORT, PROXY_PORT, SITES_PORT } from "./ports";

const SITES_DIR = resolve(fileURLToPath(new URL("./sites", import.meta.url)));
const PAGES = new Set([
  "login.html",
  "frame.html",
  "form-in-frame.html",
  "inline-login.html",
  "step1.html",
  "step2.html",
  "register.html",
  "change.html",
  "change-plain.html",
  "otp.html",
  "header-search.html",
  "clickjack.html",
]);

let proxyOn = true;
const clients = new Set<Socket>();

/** Fixture pages for any Host (`*.localhost` resolves to loopback), plus the proxy switch. */
const sites = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${SITES_PORT}`);
  if (url.pathname === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && (url.pathname === "/proxy/off" || url.pathname === "/proxy/on")) {
    proxyOn = url.pathname === "/proxy/on";
    if (!proxyOn) for (const socket of clients) socket.resetAndDestroy();
    res.writeHead(204).end();
    return;
  }
  const name = basename(url.pathname);
  if (req.method !== "GET" || !PAGES.has(name)) {
    res.writeHead(404).end();
    return;
  }
  readFile(resolve(SITES_DIR, name))
    .then((body) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body))
    .catch(() => res.writeHead(500).end());
});

/** Forwards to the API; while switched off every connection is reset. */
const proxy = createServer((req, res) => {
  const upstream = request(
    {
      host: "127.0.0.1",
      port: API_PORT,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () => res.destroy());
  req.pipe(upstream);
});
proxy.on("connection", (socket) => {
  if (!proxyOn) {
    socket.resetAndDestroy();
    return;
  }
  clients.add(socket);
  socket.on("close", () => clients.delete(socket));
});

sites.listen(SITES_PORT, "127.0.0.1");
proxy.listen(PROXY_PORT, "127.0.0.1");

function shutdown() {
  setTimeout(() => process.exit(0), 2000).unref();
  for (const socket of clients) socket.destroy();
  sites.close();
  proxy.close();
  sites.closeAllConnections();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
