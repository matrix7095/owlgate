import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { Agent, request } from "node:https";
import { join } from "node:path";
import { checkServerIdentity } from "node:tls";
import { gunzipSync } from "node:zlib";
import { type CliOutput, validateCliOutput } from "../../contracts/index.js";
import { MAX_STATUS_BYTES } from "../../kernel/panel-status.js";
import type { OrcaEnvironmentRecord } from "../orca-cli/environments.js";
import { DELTA, HAVE, pipelineBase, restoreStatus, REVISION, type StatusBase } from "./delta.js";
import { forwardDir, LOOPBACK, readForwardConfig, readForwardCredentials, STATUS_PATH } from "./forward-config.js";
import { StatusWatch } from "./watch.js";

/**
 * Reads the status of another host over a forwarded port, which the owner may set up for a host that is far away. Each side
 * proves itself with a certificate. Whatever goes wrong here, the caller asks through Orca instead, so nothing throws.
 */
const RETRY_MS = 30_000, MAX_REQUEST_MS = 6_000, HANDSHAKE_MS = 2_500, RECONNECT_MS = 250, MIN_RECONNECT_BUDGET_MS = 1_200, IDLE_MS = 40_000, MAX_REFUSED = 32;
/** The server has an answer for this project: it will not send its status. The connection itself is good. */
const REFUSALS: ReadonlySet<number> = new Set([403, 404, 409, 413, 503]);

export interface ForwardMetrics { readonly bytes: number; readonly computeMs: number; readonly delta: boolean }
export interface ForwardTarget {
  readonly name: string; readonly envId: string; readonly runtimeId: string; readonly version: string; readonly root: string;
  readonly onMetrics?: (metrics: ForwardMetrics) => void;
  /** Returns what to call when the status changes, or nothing when nobody is looking. */
  readonly watch?: (name: string, root: string) => (() => void) | undefined;
  readonly environments: () => readonly OrcaEnvironmentRecord[];
}

interface Channel {
  /** Changes with the certificate, the port, the host and the version of OwlGate. */
  readonly stamp: string; readonly port: number; readonly agent: Agent; readonly watch: StatusWatch;
  base: StatusBase | undefined; failures: number; retryAt: number;
  /** The projects that the server refused, and until when they are not asked for again. */
  readonly refused: Map<string, number>;
}
const channels = new Map<string, Channel>(), configRetryAt = new Map<string, number>();

function dropChannel(dir: string): void {
  const channel = channels.get(dir);
  channel?.watch.close();
  channel?.agent.destroy();
  channels.delete(dir);
}
export function clearStatusForwards(): void {
  [...channels.keys()].forEach(dropChannel);
  configRetryAt.clear();
}
export function stopStatusWatch(): void { channels.forEach(({ watch }) => watch.stop()); }

/** The folder with the settings of the forward to a host. Null when there is none, or when it has just failed. */
export function forwardDirectory(runtimeId?: string | null): string | null {
  if (!runtimeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(runtimeId)) return null;
  const dir = join(forwardDir(), runtimeId);
  if (existsSync(join(dir, "config.json"))) return Math.max(configRetryAt.get(dir) ?? 0, channels.get(dir)?.retryAt ?? 0) > Date.now() ? null : dir;
  dropChannel(dir);
  configRetryAt.delete(dir);
  return null;
}

class ForwardError extends Error { constructor(readonly reason: string, readonly status = 0) { super(reason); } }

export async function readForwardedStatus(dir: string, target: ForwardTarget, timeoutMs: number, warn: (detail: string) => void): Promise<CliOutput | null> {
  if ((configRetryAt.get(dir) ?? 0) > Date.now()) return null;
  const startedMs = Date.now();
  let channel: Channel | null = null;
  const giveUp = () => { dropChannel(dir); warn("fallback=identity"); return null; };
  try {
    channel = openChannel(dir, target);
    if (!channel) return giveUp();
    if (Math.max(channel.retryAt, channel.refused.get(target.root) ?? 0) > Date.now()) return null;
    const isCurrent = () => channels.get(dir) === channel, answer = await ask(channel, target, Math.min(MAX_REQUEST_MS, timeoutMs), () => isCurrent() && isSameHost(target));
    if (!answer) return null;
    const output = checkStatus(answer.value, target);
    if (!isCurrent()) return null;
    if (!isSameHost(target)) return giveUp();
    channel.refused.delete(target.root);
    channel.failures = 0;
    if (answer.metrics.bytes !== 0) channel.base = pipelineBase(target.root, output);
    target.onMetrics?.(answer.metrics);
    const notify = target.watch?.(target.name, target.root);
    if (notify && answer.revision && /^[0-9a-f-]{36}\.\d+$/.test(answer.revision)) channel.watch.wait(statusPath(target.root), answer.revision, () => { if (isCurrent() && isSameHost(target)) notify(); });
    return output;
  } catch (err) {
    const { reason, status } = explain(err, channel !== null), delayMs = holdBack(dir, channel, target.root, reason);
    warn(`fallback=${reason} code=${status} retryMs=${delayMs} stageMs=${Date.now() - startedMs}`);
    return null;
  }
}

/** Only one host may have the name, and it must still be the one that the forward was set up for. */
function isSameHost({ name, envId, runtimeId, environments }: ForwardTarget): boolean {
  const [host, ...others] = environments().filter((entry) => entry.name?.toLowerCase() === name.toLowerCase());
  return others.length === 0 && host?.name === name && host.id === envId && host.runtimeId === runtimeId;
}

/** Null when the settings are about another host. Throws when they cannot be read. */
function openChannel(dir: string, target: ForwardTarget): Channel | null {
  const { name, envId, runtimeId, version } = target, { config, port } = readForwardConfig(dir);
  if (config["name"] !== name || config["envId"] !== envId || config["runtimeId"] !== runtimeId || !isSameHost(target)) return null;
  const { tls, peer } = readForwardCredentials(dir);
  const stamp = createHash("sha256").update(JSON.stringify([name, envId, runtimeId, version, port, peer])).update(tls.cert).update(tls.key).digest("hex"), known = channels.get(dir);
  if (known?.stamp === stamp) return known;
  dropChannel(dir);
  const newAgent = () => new Agent({
    ...tls, keepAlive: true, maxSockets: 1, maxFreeSockets: 1, maxCachedSessions: 0, timeout: IDLE_MS,
    checkServerIdentity: (host, cert) => checkServerIdentity(host, cert) ?? (cert.fingerprint256 === peer ? undefined : new Error("Unexpected forward peer")),
  });
  const channel: Channel = { stamp, port, agent: newAgent(), watch: new StatusWatch(newAgent(), port), base: undefined, failures: 0, retryAt: 0, refused: new Map() };
  channels.set(dir, channel);
  return channel;
}

const statusPath = (root: string): string => STATUS_PATH + Buffer.from(root).toString("base64url");
interface Answer { readonly value: unknown; readonly revision: string | undefined; readonly metrics: ForwardMetrics }

/** A forward that was restarted closes the kept connection, so the question is asked once more on a new one. */
async function ask(channel: Channel, { root }: ForwardTarget, budgetMs: number, mayGoOn: () => boolean): Promise<Answer | null> {
  const startedMs = Date.now();
  try { return await query(channel, root, budgetMs); } catch (err) {
    const remainingMs = budgetMs - (Date.now() - startedMs), code = (err as NodeJS.ErrnoException).code ?? "";
    if (!mayGoOn() || remainingMs < MIN_RECONNECT_BUDGET_MS || !["ECONNREFUSED", "ECONNRESET", "EPIPE"].includes(code)) throw err;
    channel.agent.destroy();
    await new Promise<void>((resolve) => { setTimeout(resolve, RECONNECT_MS); });
    return mayGoOn() ? query(channel, root, remainingMs - RECONNECT_MS) : null;
  }
}

function query({ base: last, agent, port }: Channel, root: string, budgetMs: number): Promise<Answer> {
  const base = last?.root === root ? last : undefined;
  return new Promise((resolve, reject) => {
    const req = request({
      agent, hostname: LOOPBACK, port, path: statusPath(root), headers: base ? { [HAVE]: base.have, "if-none-match": base.etag } : {}, signal: AbortSignal.timeout(budgetMs),
    }, (res) => { readAnswer(res, base).then(resolve, reject); });
    const handshake = setTimeout(() => req.destroy(new ForwardError("handshake")), HANDSHAKE_MS), isConnected = () => clearTimeout(handshake);
    req.once("socket", (socket) => (req.reusedSocket ? isConnected() : socket.once("secureConnect", isConnected)));
    req.once("close", isConnected);
    req.on("error", reject);
    req.end();
  });
}

async function readAnswer(res: IncomingMessage, base: StatusBase | undefined): Promise<Answer> {
  const { [REVISION]: current, [DELTA]: digest, etag, "content-encoding": encoding, "x-owlgate-compute-ms": spent } = res.headers, ms = Number(spent);
  const revision = typeof current === "string" ? current : undefined, computeMs = Number.isSafeInteger(ms) && ms >= 0 ? ms : 0;
  if (res.statusCode === 304 && base && etag === base.etag) {
    res.resume();
    return { value: JSON.parse(base.body), revision, metrics: { bytes: 0, computeMs, delta: true } };
  }
  if (res.statusCode !== 200 || encoding !== "gzip") {
    res.on("error", () => {}).destroy();
    throw new ForwardError("scope", res.statusCode);
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > MAX_STATUS_BYTES) throw new Error("Forward result too large");
    chunks.push(chunk);
  }
  const result: unknown = JSON.parse(gunzipSync(Buffer.concat(chunks), { maxOutputLength: MAX_STATUS_BYTES }).toString("utf8"));
  if (Array.isArray(digest)) throw new Error("Invalid status digest");
  return { value: digest === undefined ? result : restoreStatus(result, digest, base), revision, metrics: { bytes, computeMs, delta: digest !== undefined } };
}

function checkStatus(value: unknown, { version, root }: ForwardTarget): CliOutput {
  const parsed = validateCliOutput(value), data = parsed.ok ? parsed.value.data : undefined;
  if (parsed.ok && data?.["cliVersion"] !== version) throw new ForwardError("version");
  if (!parsed.ok || !parsed.value.ok || parsed.value.command !== "status" || data?.["repoRoot"] !== root || !Array.isArray(data["pipelines"])) throw new ForwardError("response");
  return parsed.value;
}

function explain(err: unknown, hasChannel: boolean): { readonly reason: string; readonly status: number } {
  if (!hasChannel) return { reason: "config", status: 0 };
  const { reason, status = 0, name, message } = err as Partial<ForwardError>;
  if (reason) return { reason: reason === "scope" && !REFUSALS.has(status) ? "connection" : reason, status };
  if (name === "TimeoutError" || name === "AbortError") return { reason: "timeout", status };
  return { reason: /certificate|peer/i.test(message ?? "") ? "certificate" : "connection", status };
}

/** Sets when the forward may be used again, and returns how long that is. A lost connection is tried again soon, everything else later. */
function holdBack(dir: string, channel: Channel | null, root: string, reason: string): number {
  const retryAt = Date.now() + RETRY_MS;
  if (!channel) {
    dropChannel(dir);
    configRetryAt.set(dir, retryAt);
    return RETRY_MS;
  }
  if (reason === "scope") {
    if (channel.refused.size >= MAX_REFUSED) channel.refused.delete(channel.refused.keys().next().value!);
    channel.refused.set(root, retryAt);
    return RETRY_MS;
  }
  channel.watch.stop();
  channel.agent.destroy();
  channel.base = undefined;
  const delayMs = ["connection", "timeout", "handshake"].includes(reason) ? Math.min(RETRY_MS, 1000 * 2 ** Math.min(5, channel.failures++)) : RETRY_MS;
  channel.retryAt = Date.now() + delayMs;
  return delayMs;
}
