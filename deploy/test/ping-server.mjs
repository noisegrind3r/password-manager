// Stand-in for a healthchecks.io-style ping URL: appends "METHOD path" to /tmp/requests.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    appendFileSync("/tmp/requests", `${req.method} ${req.url}\n`);
    res.writeHead(200).end("OK");
  });
}).listen(8080);
