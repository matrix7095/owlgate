import { realpathSync } from "node:fs";
import { createServer } from "node:https";
import { isAbsolute, join } from "node:path";
import type { TLSSocket } from "node:tls";
import { gzipSync } from "node:zlib";
import { forwardLedger } from "./forward-ledger.js";
import { DELTA, encodeStatus, HAVE, REVISION, WAIT } from "../shared/forward-delta.js";
import { PANEL_STATUS_ARGS } from "../shared/panel-status.js";
import { forwardDir, LOOPBACK, readForwardConfig, readForwardCredentials, STATUS_PATH } from "../shared/status-forward.js";
import { parseCliArgs } from "./args.js";
import { handleV1Status } from "./commands/status-report-cmd.js";

export function createStatusForward(version: string, dir = join(forwardDir(), "server"), dbPath?: string) {
  const { port, config } = readForwardConfig(dir);
  const roots = config["roots"];
  if (!Array.isArray(roots) || !roots.length || !roots.every((p) => typeof p === "string" && isAbsolute(p) && realpathSync(p) === p)) {
    throw new Error("Expected canonical repository roots");
  }
  const scopes = new Map(roots.map((root: string) => [STATUS_PATH + Buffer.from(root).toString("base64url"), root]));
  const { tls, peer } = readForwardCredentials(dir);
  const ledger = forwardLedger(dbPath);
  const server = createServer({
    ...tls, requestCert: true, handshakeTimeout: 5_000, requestTimeout: 6_000, headersTimeout: 5_000,
    keepAliveTimeout: 45_000, maxHeaderSize: 8192,
  }, (req, res) => {
    const reject = (status: number) => { res.writeHead(status, { connection: "close" }).end(); };
    const socket = req.socket as TLSSocket;
    if (!socket.authorized || socket.getPeerCertificate().fingerprint256 !== peer) return reject(403);
    const root = scopes.get(req.url ?? "");
    if (req.method !== "GET" || !root || req.headers.origin !== undefined || req.headers["transfer-encoding"] || req.headers["content-length"]) {
      return reject(404);
    }
    try {
      if (realpathSync(root) !== root) return reject(403);
      const { store, revision } = ledger.current();
      const wait = req.headers[WAIT];
      if (wait !== undefined) {
        if (typeof wait !== "string" || !/^[0-9a-f-]{36}\.\d+$/.test(wait)) return reject(400);
        const finish = (next: string) => { res.writeHead(204, { [REVISION]: next, "cache-control": "no-store" }).end(); };
        if (wait !== revision) return finish(revision);
        const deadline = Date.now() + 20_000;
        const tick = setInterval(() => {
          try {
            const next = ledger.current().revision;
            if (next !== revision || Date.now() >= deadline) finish(next);
          } catch { reject(503); }
        }, 300);
        tick.unref();
        res.once("close", () => clearInterval(tick));
        return;
      }
      const started = Date.now();
      const args = parseCliArgs([...PANEL_STATUS_ARGS, "--repo-root", root, "--json"]);
      const { output } = handleV1Status(args, { cwd: root }, version, store, true);
      if (!output.ok || output.data?.["repoRoot"] !== root) return reject(409);
      const have = req.headers[HAVE];
      const encoded = encodeStatus(output, typeof have === "string" ? have : undefined, req.headers["if-none-match"]);
      if (!encoded) return reject(413);
      const headers = {
        "cache-control": "private, no-cache", etag: encoded.etag, [REVISION]: revision,
        "x-owlgate-compute-ms": Date.now() - started,
      };
      if (encoded.body === null) {
        res.writeHead(304, headers).end();
        return;
      }
      const payload = gzipSync(encoded.body);
      res.writeHead(200, {
        "content-type": "application/json", "content-encoding": "gzip",
        ...headers, "content-length": payload.length,
        ...(encoded.digest ? { [DELTA]: encoded.digest } : {}),
      }).end(payload);
    } catch { return reject(503); }
  });
  server.on("close", ledger.close);
  server.maxConnections = 8;
  server.setTimeout(60_000);
  return { server, port };
}

export function startStatusForward(version: string): void {
  const { server, port } = createStatusForward(version);
  server.listen(port, LOOPBACK, () => process.stderr.write(`OwlGate read-only status on ${LOOPBACK}:${port}\n`));
}
