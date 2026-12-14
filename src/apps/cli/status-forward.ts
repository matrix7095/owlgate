import { realpathSync } from "node:fs";
import { createServer } from "node:https";
import { isAbsolute, join } from "node:path";
import type { TLSSocket } from "node:tls";
import { gzipSync } from "node:zlib";
import { SqliteV1Store } from "../../adapters/sqlite/store.js";
import { PANEL_STATUS_ARGS } from "../shared/panel-status.js";
import { forwardDir, LOOPBACK, MAX_STATUS_BYTES, readForwardConfig, readForwardCredentials, STATUS_PATH } from "../shared/status-forward.js";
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
      const store = new SqliteV1Store(dbPath, { readOnly: true });
      try {
        const args = parseCliArgs([...PANEL_STATUS_ARGS, "--repo-root", root, "--json"]);
        const { output } = handleV1Status(args, { cwd: root }, version, store, true);
        if (!output.ok || output.data?.["repoRoot"] !== root) return reject(409);
        const json = JSON.stringify(output);
        if (Buffer.byteLength(json) > MAX_STATUS_BYTES) return reject(413);
        const payload = gzipSync(json);
        res.writeHead(200, {
          "content-type": "application/json", "content-encoding": "gzip",
          "cache-control": "no-store", "content-length": payload.length,
        }).end(payload);
      } finally { store.close(); }
    } catch { return reject(503); }
  });
  server.maxConnections = 8;
  server.setTimeout(60_000);
  return { server, port };
}

export function startStatusForward(version: string): void {
  const { server, port } = createStatusForward(version);
  server.listen(port, LOOPBACK, () => process.stderr.write(`OwlGate read-only status on ${LOOPBACK}:${port}\n`));
}
