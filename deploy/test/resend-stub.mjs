// Stand-in for the Resend HTTP API in the container check only (never installed on a server).
// POST /emails -> 200 {id}; each accepted email is appended as one JSON line to OUT_FILE
// (the Authorization header is reduced to "present"/"missing").
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.env.PORT ?? 3299);
const out = process.env.OUT_FILE ?? "/var/lib/resend-stub/emails.jsonl";

createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    if (req.method !== "POST" || req.url !== "/emails") {
      res.writeHead(404).end();
      return;
    }
    let email;
    try {
      email = JSON.parse(body);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const id = randomUUID();
    appendFileSync(
      out,
      JSON.stringify({
        id,
        at: new Date().toISOString(),
        auth: req.headers.authorization?.startsWith("Bearer ") ? "present" : "missing",
        idempotencyKey: req.headers["idempotency-key"] ?? null,
        to: email.to,
        subject: email.subject,
      }) + "\n",
    );
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id }));
  });
}).listen(port, "127.0.0.1");
