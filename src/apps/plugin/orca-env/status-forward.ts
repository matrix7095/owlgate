import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { Agent, request } from "node:https";
import { join } from "node:path";
import { checkServerIdentity } from "node:tls";
import { gunzipSync } from "node:zlib";
import { validateCliOutput, type CliOutput } from "../../../contracts/index.js";
import { DELTA, HAVE, pipelineBase, restoreStatus, REVISION, WAIT } from "../../shared/forward-delta.js";
import { forwardDir, LOOPBACK, MAX_STATUS_BYTES, readForwardConfig, readForwardCredentials, STATUS_PATH } from "../../shared/status-forward.js";
import type { OrcaEnvironmentRecord } from "./types.js";

interface Channel {
  readonly stamp: string;
  readonly agent: Agent;
  readonly watchAgent: Agent;
  base: ReturnType<typeof pipelineBase>;
  failures: number;
  watchRetryAt: number;
  retryAt: number;
  readonly refused: Map<string, number>;
}

const channels = new Map<string, Channel>();
const configRetryAt = new Map<string, number>();

interface Watch {
  channel: Channel;
  root: string;
  revision: string;
  until: number;
  cancel: () => void;
}
let watch: Watch | undefined;

export function stopStatusWatch(): void {
  const old = watch;
  watch = undefined;
  old?.cancel();
}

function dropChannel(dir: string): void {
  const entry = channels.get(dir);
  if (entry && watch?.channel === entry) stopStatusWatch();
  entry?.watchAgent.destroy();
  entry?.agent.destroy();
  channels.delete(dir);
}

export function clearStatusForwards(): void {
  for (const dir of channels.keys()) dropChannel(dir);
  configRetryAt.clear();
}

export function forwardDirectory(runtimeId?: string | null): string | null {
  if (!runtimeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(runtimeId)) return null;
  const dir = join(forwardDir(), runtimeId);
  if (!existsSync(join(dir, "config.json"))) {
    dropChannel(dir);
    configRetryAt.delete(dir);
    return null;
  }
  if (Math.max(configRetryAt.get(dir) ?? 0, channels.get(dir)?.retryAt ?? 0) > Date.now()) return null;
  return dir;
}

const statusPath = (root: string) => STATUS_PATH + Buffer.from(root).toString("base64url");

function waitForChange(channel: Channel, port: number, root: string, revision: string, notify: () => void, until = Date.now() + 65_000) {
  if (channel.watchRetryAt > Date.now()) return;
  if (watch?.channel === channel && watch.root === root && watch.revision === revision) {
    watch.until = until;
    return;
  }
  stopStatusWatch();
  const req = request({
    agent: channel.watchAgent, hostname: LOOPBACK, port, path: statusPath(root),
    headers: { [WAIT]: revision }, signal: AbortSignal.timeout(25_000),
  });
  const started = Date.now();
  const active = watch = { channel, root, revision, until, cancel: () => req.destroy() };
  const finish = (refresh: boolean) => {
    if (watch !== active) return;
    watch = undefined;
    if (refresh) notify();
  };
  req.once("response", (res) => {
    res.on("error", () => finish(true));
    res.resume();
    if (watch !== active) return;
    if (res.statusCode !== 204) return finish(false);
    if (res.headers[REVISION] !== revision) return finish(true);
    finish(false);
    if (Date.now() < active.until && Date.now() - started >= 15_000) {
      waitForChange(channel, port, root, revision, notify, active.until);
    }
  });
  req.once("error", () => {
    if (watch !== active) return;
    channel.watchRetryAt = Date.now() + 5_000;
    finish(true);
  });
  req.end();
}

export interface ForwardMetrics { bytes: number; computeMs: number; delta: boolean }
type Response = { value: unknown; revision: string | undefined; metrics: ForwardMetrics };

function query(channel: Channel, port: number, root: string, budget: number): Promise<Response> {
  const base = channel.base?.root === root ? channel.base : undefined;
  return new Promise((resolve, reject) => {
    const req = request({
      agent: channel.agent, hostname: LOOPBACK, port, path: statusPath(root),
      headers: base ? { [HAVE]: base.have, "if-none-match": base.etag } : {},
      signal: AbortSignal.timeout(budget),
    }, (res) => {
      res.on("error", reject);
      const current = res.headers[REVISION], ms = Number(res.headers["x-owlgate-compute-ms"]);
      const revision = typeof current === "string" ? current : undefined;
      const computeMs = Number.isSafeInteger(ms) && ms >= 0 ? ms : 0;
      if (res.statusCode === 304 && base && res.headers.etag === base.etag) {
        res.resume();
        resolve({ value: JSON.parse(base.body), revision, metrics: { bytes: 0, computeMs, delta: true } });
        return;
      }
      if (res.statusCode !== 200 || res.headers["content-encoding"] !== "gzip") {
        res.destroy();
        reject(new Error("Forward refused status", { cause: res.statusCode }));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_STATUS_BYTES) res.destroy(new Error("Forward result too large"));
        else chunks.push(chunk);
      });
      res.on("end", () => {
        try {
          const json = gunzipSync(Buffer.concat(chunks), { maxOutputLength: MAX_STATUS_BYTES });
          const result: unknown = JSON.parse(json.toString("utf8"));
          const digest = res.headers[DELTA];
          if (digest !== undefined && typeof digest !== "string") throw new Error("Invalid status digest");
          const value = digest === undefined ? result : restoreStatus(result, digest, base);
          resolve({ value, revision, metrics: { bytes, computeMs, delta: digest !== undefined } });
        } catch (err) { reject(err); }
      });
    });
    const handshake = setTimeout(() => req.destroy(new Error("Forward handshake timed out")), 2500);
    req.once("socket", (socket) => {
      if (req.reusedSocket) clearTimeout(handshake);
      else socket.once("secureConnect", () => clearTimeout(handshake));
    });
    req.once("close", () => clearTimeout(handshake));
    req.on("error", reject);
    req.end();
  });
}

export interface ForwardTarget {
  readonly name: string;
  readonly envId: string;
  readonly runtimeId: string;
  readonly version: string;
  readonly root: string;
  readonly onMetrics?: (metrics: ForwardMetrics) => void;
  readonly watch?: (name: string, root: string) => (() => void) | undefined;
  readonly environments: () => readonly OrcaEnvironmentRecord[];
}

export async function readForwardedStatus(
  dir: string, target: ForwardTarget, timeoutMs: number, warn: (detail: string) => void,
): Promise<CliOutput | null> {
  const { name, envId, runtimeId, root, version } = target;
  const matches = () => {
    const rows = target.environments().filter((e) => e.name?.toLowerCase() === name.toLowerCase());
    return rows.length === 1 && rows[0]?.name === name && rows[0].id === envId && rows[0].runtimeId === runtimeId;
  };
  if ((configRetryAt.get(dir) ?? 0) > Date.now()) return null;
  let channel: Channel | undefined;
  let reason = "config";
  const started = Date.now();
  try {
    const { config, port } = readForwardConfig(dir);
    if (config["name"] !== name || config["envId"] !== envId || config["runtimeId"] !== runtimeId || !matches()) {
      dropChannel(dir);
      warn("fallback=identity");
      return null;
    }
    const { tls, peer } = readForwardCredentials(dir);
    const stamp = createHash("sha256").update(JSON.stringify([name, envId, runtimeId, version, port, peer])).update(tls.cert).update(tls.key).digest("hex");
    channel = channels.get(dir);
    if (channel?.stamp !== stamp) {
      dropChannel(dir);
      const createAgent = () => new Agent({
        ...tls, keepAlive: true, maxSockets: 1, maxFreeSockets: 1, maxCachedSessions: 0, timeout: 40_000,
        checkServerIdentity: (host, cert) => checkServerIdentity(host, cert) ??
          (cert.fingerprint256 === peer ? undefined : new Error("Unexpected forward peer")),
      });
      channel = { stamp, agent: createAgent(), watchAgent: createAgent(), base: undefined, failures: 0, watchRetryAt: 0, retryAt: 0, refused: new Map() };
      channels.set(dir, channel);
    }
    if (Math.max(channel.retryAt, channel.refused.get(root) ?? 0) > Date.now()) return null;
    reason = "connection";
    const budget = Math.min(6000, timeoutMs);
    let response: Response;
    try {
      response = await query(channel, port, root, budget);
    } catch (err) {
      const remaining = budget - (Date.now() - started);
      if (channels.get(dir) !== channel || !matches() || remaining < 1200 ||
          !(err instanceof Error) || !["ECONNREFUSED", "ECONNRESET", "EPIPE"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
      channel.agent.destroy();
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
      if (channels.get(dir) !== channel || !matches()) return null;
      response = await query(channel, port, root, remaining - 250);
    }
    const parsed = validateCliOutput(response.value);
    reason = parsed.ok && parsed.value.data?.["cliVersion"] !== version ? "version" : "response";
    if (!parsed.ok || !parsed.value.ok || parsed.value.command !== "status" ||
        parsed.value.data?.["cliVersion"] !== version || parsed.value.data["repoRoot"] !== root ||
        !Array.isArray(parsed.value.data["pipelines"])) throw new Error("Unexpected status");
    if (channels.get(dir) !== channel) return null;
    if (!matches()) { dropChannel(dir); warn("fallback=identity"); return null; }
    channel.refused.delete(root);
    channel.failures = 0;
    if (response.metrics.bytes !== 0) channel.base = pipelineBase(root, parsed.value);
    target.onMetrics?.(response.metrics);
    const notify = target.watch?.(name, root);
    if (notify && response.revision && /^[0-9a-f-]{36}\.\d+$/.test(response.revision)) {
      waitForChange(channel, port, root, response.revision, () => {
        if (channels.get(dir) === channel && matches()) notify();
      });
    }
    return parsed.value;
  } catch (err) {
    const code = err instanceof Error && typeof err.cause === "number" ? err.cause : 0;
    let delay = 30_000;
    const retryAt = Date.now() + delay;
    if (!channel) {
      dropChannel(dir);
      configRetryAt.set(dir, retryAt);
    } else if ([403, 404, 409, 413, 503].includes(code)) {
      reason = "scope";
      if (channel.refused.size >= 32) channel.refused.delete(channel.refused.keys().next().value!);
      channel.refused.set(root, retryAt);
    } else {
      if (err instanceof Error) {
        if (err.message.includes("handshake")) reason = "handshake";
        else if (err.name === "TimeoutError" || err.name === "AbortError") reason = "timeout";
        else if (/certificate|peer/i.test(err.message)) reason = "certificate";
      }
      if (watch?.channel === channel) stopStatusWatch();
      channel.agent.destroy();
      channel.base = undefined;
      if (reason === "connection" || reason === "timeout" || reason === "handshake") {
        delay = Math.min(30_000, 1000 * 2 ** Math.min(5, channel.failures++));
      }
      channel.retryAt = Date.now() + delay;
    }
    warn(`fallback=${reason} code=${code} retryMs=${delay} stageMs=${Date.now() - started}`);
    return null;
  }
}
