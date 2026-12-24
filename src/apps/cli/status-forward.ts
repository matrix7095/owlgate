import { realpathSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { isAbsolute, join } from "node:path";
import type { TLSSocket } from "node:tls";
import { gzipSync } from "node:zlib";
import { DELTA, encodeStatus, HAVE, REVISION, WAIT } from "../../adapters/host-status/delta.js";
import { forwardDir, LOOPBACK, readForwardConfig, readForwardCredentials, STATUS_PATH } from "../../adapters/host-status/forward-config.js";
import { PANEL_STATUS_ARGS } from "../../kernel/panel-status.js";
import { parseCliArgs } from "./args.js";
import { handleV1Status } from "./commands/status-report-cmd.js";
import { forwardLedger } from "./forward-ledger.js";

/**
 * Serves the status of this host to one panel on another host. It is read-only: it knows two questions, the status of a listed repository
 * and whether the ledger has changed, and it answers only the one certificate that the owner has put here.
 */
const WAIT_MS = 20_000, POLL_MS = 300, MAX_CONNECTIONS = 8;
const LIMITS = { handshakeTimeout: 5_000, requestTimeout: 6_000, headersTimeout: 5_000, keepAliveTimeout: 45_000, maxHeaderSize: 8192 } as const;
type Ledger = ReturnType<typeof forwardLedger>;

const reject = (res: ServerResponse, status: number): void => { res.writeHead(status, { connection: "close" }).end(); };

export function createStatusForward(version: string, dir = join(forwardDir(), "server"), dbPath?: string): { readonly server: Server; readonly port: number } {
  const { port, config } = readForwardConfig(dir), roots = readRoots(config["roots"]), { tls, peer } = readForwardCredentials(dir), ledger = forwardLedger(dbPath);
  const server = createServer({ ...tls, ...LIMITS, requestCert: true }, (req, res) => {
    const socket = req.socket as TLSSocket, root = roots.get(req.url ?? "");
    if (!socket.authorized || socket.getPeerCertificate().fingerprint256 !== peer) return reject(res, 403);
    if (!root || !isPlainRead(req)) return reject(res, 404);
    try {
      if (realpathSync(root) !== root) return reject(res, 403);
      const wait = req.headers[WAIT];
      return wait === undefined ? sendStatus(req, res, root, version, ledger) : waitForChange(res, wait, ledger);
    } catch { return reject(res, 503); }
  });
  server.on("close", ledger.close);
  server.maxConnections = MAX_CONNECTIONS;
  server.setTimeout(60_000);
  return { server, port };
}

/** The folders that the owner has listed, each under its own address. */
function readRoots(roots: unknown): ReadonlyMap<string, string> {
  const isRoot = (path: unknown): path is string => typeof path === "string" && isAbsolute(path) && realpathSync(path) === path;
  if (!Array.isArray(roots) || roots.length === 0 || !roots.every(isRoot)) throw new Error("Expected canonical repository roots");
  return new Map(roots.map((root) => [STATUS_PATH + Buffer.from(root).toString("base64url"), root]));
}

/** A browser sends an origin. A request with a body is no question that this server knows. */
const isPlainRead = ({ method, headers }: IncomingMessage): boolean => method === "GET" && headers.origin === undefined && !headers["transfer-encoding"] && !headers["content-length"];

/** Answers when the ledger is no longer at the revision that the panel knows, or at the end of the wait. */
function waitForChange(res: ServerResponse, known: string | readonly string[], ledger: Ledger): void {
  if (typeof known !== "string" || !/^[0-9a-f-]{36}\.\d+$/.test(known)) return reject(res, 400);
  const finish = (revision: string): void => { res.writeHead(204, { [REVISION]: revision, "cache-control": "no-store" }).end(); }, { revision } = ledger.current(), deadline = Date.now() + WAIT_MS;
  if (known !== revision) return finish(revision);
  const timer = setInterval(() => {
    try {
      const next = ledger.current().revision;
      if (next === revision && Date.now() < deadline) return;
      clearInterval(timer);
      finish(next);
    } catch { clearInterval(timer); reject(res, 503); }
  }, POLL_MS);
  timer.unref();
  res.once("close", () => clearInterval(timer));
}

function sendStatus({ headers: asked }: IncomingMessage, res: ServerResponse, root: string, version: string, ledger: Ledger): void {
  const startedMs = Date.now(), { store, revision } = ledger.current(), have = asked[HAVE], { output } = handleV1Status(parseCliArgs([...PANEL_STATUS_ARGS, "--repo-root", root, "--json"]), { cwd: root }, version, store, true);
  if (!output.ok || output.data?.["repoRoot"] !== root) return reject(res, 409);
  const encoded = encodeStatus(output, typeof have === "string" ? have : undefined, asked["if-none-match"]);
  if (!encoded) return reject(res, 413);
  const headers = { "cache-control": "private, no-cache", etag: encoded.etag, [REVISION]: revision, "x-owlgate-compute-ms": Date.now() - startedMs };
  if (encoded.body === null) return void res.writeHead(304, headers).end();
  const body = gzipSync(encoded.body);
  res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", ...headers, "content-length": body.length, ...(encoded.digest ? { [DELTA]: encoded.digest } : {}) }).end(body);
}

export function startStatusForward(version: string): void {
  const { server, port } = createStatusForward(version);
  server.listen(port, LOOPBACK, () => process.stderr.write(`OwlGate read-only status on ${LOOPBACK}:${port}\n`));
}
