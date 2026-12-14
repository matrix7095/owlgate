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
}

const channels = new Map<string, Channel>();

export function clearStatusForwards(): void {
  for (const entry of channels.values()) entry.agent.destroy();
  channels.clear();
}

export function forwardDirectory(runtimeId?: string | null): string | null {
  if (!runtimeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(runtimeId)) return null;
  const dir = join(forwardDir(), runtimeId);
  return existsSync(join(dir, "config.json")) ? dir : null;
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
        reject(new Error("Forward refused status"));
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
  let channel: Channel | undefined;
  try {
    const { config, port } = readForwardConfig(dir);
    if (config["name"] !== name || config["envId"] !== envId || config["runtimeId"] !== runtimeId || !matches()) return null;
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
      channel = { stamp, agent, retryAt: 0 };
      channels.set(dir, channel);
    }
    if (channel.retryAt > Date.now()) return null;
    const parsed = validateCliOutput(await query(channel.agent, port, root, Math.min(6000, timeoutMs)));
    if (!parsed.ok || !parsed.value.ok || parsed.value.command !== "status" ||
        parsed.value.data?.["cliVersion"] !== version || parsed.value.data["repoRoot"] !== root ||
        !Array.isArray(parsed.value.data["pipelines"])) throw new Error("Unexpected status");
    if (channels.get(dir) !== channel || !matches()) return null;
    return parsed.value;
  } catch {
    if (channel) {
      channel.agent.destroy();
      channel.retryAt = Date.now() + 30_000;
    }
    warn("Loopback status unavailable. Using paired terminal.");
    return null;
  }
}
