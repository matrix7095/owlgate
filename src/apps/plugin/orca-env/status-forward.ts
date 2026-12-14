import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { Agent, request } from "node:https";
import { join } from "node:path";
import { checkServerIdentity } from "node:tls";
import { gunzipSync } from "node:zlib";
import { validateCliOutput, type CliOutput } from "../../../contracts/index.js";
import { forwardDir, LOOPBACK, MAX_STATUS_BYTES, readForwardConfig, readForwardCredentials, STATUS_PATH } from "../../shared/status-forward.js";
import type { OrcaEnvironmentRecord } from "./types.js";

interface Channel {
  readonly stamp: string;
  readonly agent: Agent;
  retryAt: number;
  readonly refused: Map<string, number>;
}

const channels = new Map<string, Channel>();
const configRetryAt = new Map<string, number>();

function dropChannel(dir: string): void {
  channels.get(dir)?.agent.destroy();
  channels.delete(dir);
}

export function clearStatusForwards(): void {
  for (const entry of channels.values()) entry.agent.destroy();
  channels.clear();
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

function query(agent: Agent, port: number, root: string, budget: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({
      agent, hostname: LOOPBACK, port, path: STATUS_PATH + Buffer.from(root).toString("base64url"),
      signal: AbortSignal.timeout(budget),
    }, (res) => {
      res.on("error", reject);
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
          resolve(JSON.parse(json.toString("utf8")));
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
    const stamp = createHash("sha256").update(JSON.stringify([name, envId, runtimeId, port, peer])).update(tls.cert).update(tls.key).digest("hex");
    channel = channels.get(dir);
    if (channel?.stamp !== stamp) {
      channel?.agent.destroy();
      const agent = new Agent({
        ...tls, keepAlive: true, maxSockets: 1, maxFreeSockets: 1, maxCachedSessions: 0, timeout: 40_000,
        checkServerIdentity: (host, cert) => checkServerIdentity(host, cert) ??
          (cert.fingerprint256 === peer ? undefined : new Error("Unexpected forward peer")),
      });
      channel = { stamp, agent, retryAt: 0, refused: new Map() };
      channels.set(dir, channel);
    }
    if (Math.max(channel.retryAt, channel.refused.get(root) ?? 0) > Date.now()) return null;
    reason = "connection";
    const parsed = validateCliOutput(await query(channel.agent, port, root, Math.min(6000, timeoutMs)));
    reason = parsed.ok && parsed.value.data?.["cliVersion"] !== version ? "version" : "response";
    if (!parsed.ok || !parsed.value.ok || parsed.value.command !== "status" ||
        parsed.value.data?.["cliVersion"] !== version || parsed.value.data["repoRoot"] !== root ||
        !Array.isArray(parsed.value.data["pipelines"])) throw new Error("Unexpected status");
    if (channels.get(dir) !== channel) return null;
    if (!matches()) { dropChannel(dir); warn("fallback=identity"); return null; }
    channel.refused.delete(root);
    return parsed.value;
  } catch (err) {
    const code = err instanceof Error && typeof err.cause === "number" ? err.cause : 0;
    const retryAt = Date.now() + 30_000;
    if (!channel) {
      dropChannel(dir);
      configRetryAt.set(dir, retryAt);
    } else if ([403, 404, 409, 413, 503].includes(code)) {
      // A denied root or script-backed policy must not penalize sibling checkouts.
      reason = "scope";
      if (channel.refused.size >= 32) channel.refused.delete(channel.refused.keys().next().value!);
      channel.refused.set(root, retryAt);
    } else {
      if (err instanceof Error) {
        if (err.message.includes("handshake")) reason = "handshake";
        else if (err.name === "TimeoutError" || err.name === "AbortError") reason = "timeout";
        else if (/certificate|peer/i.test(err.message)) reason = "certificate";
      }
      channel.agent.destroy();
      channel.retryAt = retryAt;
    }
    warn(`fallback=${reason} code=${code} retryMs=30000 stageMs=${Date.now() - started}`);
    return null;
  }
}
