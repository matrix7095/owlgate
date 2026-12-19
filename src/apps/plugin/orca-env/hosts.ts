import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { PAIRED_ENV_PREFIX } from "../host-key.js";
import { execFileAsync, runOrcaJsonAsync } from "./local-cli.js";
import { envState, trimOpt } from "./state.js";
import { CLI_HOSTS_CACHE_TTL_MS, type CliHostsRes, type OrcaCliHostEntry, type OrcaEnvironmentRecord } from "./types.js";

function orcaEnvironmentsFile(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const custom = env["ORCA_USER_DATA_PATH"]?.trim();
  if (custom) return join(custom, "orca-environments.json");
  if (platform === "win32") return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", "orca-environments.json");
  if (platform === "darwin") return join(home, "Library", "Application Support", "orca", "orca-environments.json");
  return join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "orca", "orca-environments.json");
}

export function environmentsConfigFingerprint(filePath = orcaEnvironmentsFile()): string | null {
  try {
    if (!existsSync(filePath)) return null;
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isPlainObject(parsed) || !Array.isArray(parsed["environments"])) return null;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const normalized = parsed["environments"].filter(isPlainObject).map((row) => ({
      id: str(row["id"]), name: str(row["name"]), runtimeId: str(row["runtimeId"]), preferredEndpointId: str(row["preferredEndpointId"]),
      endpoints: Array.isArray(row["endpoints"]) ? row["endpoints"].map((e) => (isPlainObject(e) ? str(e["endpoint"]) : "")).filter(Boolean).sort() : [],
    })).sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
    return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
  } catch { return null; }
}

export function readOrcaEnvironmentsFile(filePath = orcaEnvironmentsFile()): readonly OrcaEnvironmentRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isPlainObject(parsed) || !Array.isArray(parsed["environments"])) return [];
    const out: OrcaEnvironmentRecord[] = [];
    for (const row of parsed["environments"]) {
      if (!isPlainObject(row)) continue;
      const name = trimOpt(row["name"]);
      if (!name) continue;
      const [id, runtimeId] = [trimOpt(row["id"]), trimOpt(row["runtimeId"])];
      out.push({ name, ...(id ? { id } : {}), ...(runtimeId ? { runtimeId } : {}) });
    }
    return out;
  } catch { return []; }
}

export function parseOrcaHostListJson(rawJson: string): readonly OrcaCliHostEntry[] {
  const parsed: unknown = JSON.parse(rawJson);
  const result = isPlainObject(parsed) && parsed["ok"] !== false && isPlainObject(parsed["result"]) ? parsed["result"] : null;
  const rows = result?.["hosts"];
  if (!Array.isArray(rows)) throw new Error("Invalid Orca host list");
  const out: OrcaCliHostEntry[] = [];
  for (const row of rows) {
    if (!isPlainObject(row)) continue;
    const kind = typeof row["kind"] === "string" ? row["kind"] : undefined;
    const name = typeof row["name"] === "string" ? row["name"] : undefined;
    const id = typeof row["id"] === "string" ? row["id"] : undefined;
    const runtimeId = typeof row["runtimeId"] === "string" ? row["runtimeId"] : undefined;
    const machineName = typeof row["machineName"] === "string" ? row["machineName"] : undefined;
    const platform = typeof row["platform"] === "string" ? row["platform"] : undefined;
    if (kind === "local") out.push({ hostId: "local", label: machineName ? `Local (${machineName})` : "Local", kind: "local", ...(platform ? { platform } : {}) });
    else if (kind === "environment" && name) {
      out.push({
        hostId: `${PAIRED_ENV_PREFIX}${name}`,
        label: name,
        kind: "environment",
        envName: name,
        ...(id ? { envId: id } : {}),
        ...(runtimeId ? { runtimeId } : {}),
        ...(platform ? { platform } : {}),
      });
    }
  }
  return out;
}

export function mergeOrcaEnvironmentsIntoHosts(baseHosts: readonly OrcaCliHostEntry[], environments: readonly OrcaEnvironmentRecord[]): OrcaCliHostEntry[] {
  const hosts = [...baseHosts];
  const [indexByHostId, indexByEnvId] = [new Map<string, number>(), new Map<string, number>()];
  hosts.forEach((h, i) => { indexByHostId.set(h.hostId.toLowerCase(), i); if (h.envId) indexByEnvId.set(h.envId, i); });
  for (const env of environments) {
    const name = trimOpt(env?.name);
    if (!name) continue;
    const hostId = `${PAIRED_ENV_PREFIX}${name}`;
    const [envId, runtimeId] = [trimOpt(env.id), trimOpt(env.runtimeId)];
    const existingIdx = indexByHostId.get(hostId.toLowerCase()) ?? (envId ? indexByEnvId.get(envId) : undefined);
    if (existingIdx !== undefined) {
      const prev = hosts[existingIdx]!;
      hosts[existingIdx] = { ...prev, ...(envId && !prev.envId ? { envId } : {}), ...(runtimeId && !prev.runtimeId ? { runtimeId } : {}) };
      if (hosts[existingIdx]!.envId) indexByEnvId.set(hosts[existingIdx]!.envId!, existingIdx);
      continue;
    }
    const nextIdx = hosts.length;
    indexByHostId.set(hostId.toLowerCase(), nextIdx);
    if (envId) indexByEnvId.set(envId, nextIdx);
    hosts.push({ hostId, label: name, kind: "environment", envName: name, ...(envId ? { envId } : {}), ...(runtimeId ? { runtimeId } : {}) });
  }
  return hosts;
}

export async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), opts: { readonly force?: boolean } = {}): Promise<CliHostsRes> {
  if (opts.force) envState.cacheEpoch += 1;
  const [stamp, epoch] = [environmentsConfigFingerprint(), envState.cacheEpoch];
  const cached = envState.cliHostsCache;
  if (!opts.force && cached && cached.epoch === epoch && cached.stamp === stamp && Date.now() - cached.atMs < CLI_HOSTS_CACHE_TTL_MS) return cached.result;
  try {
    const { stdout } = await execFileAsync(orcaBin, ["host", "list", "--json"], { encoding: "utf8", timeout: 6_000 });
    let hosts = [...parseOrcaHostListJson(stdout)];
    const fileEnvs = readOrcaEnvironmentsFile();
    if (fileEnvs.length > 0) hosts = mergeOrcaEnvironmentsIntoHosts(hosts, fileEnvs);
    if (fileEnvs.length === 0 || hosts.some((h) => h.kind === "environment" && (!h.runtimeId || !h.envId))) {
      try {
        const envRes = await runOrcaJsonAsync(orcaBin, ["environment", "list"], 6_000);
        const resObj = isPlainObject(envRes["result"]) ? envRes["result"] : null;
        const envs = resObj && Array.isArray(resObj["environments"]) ? (resObj["environments"] as readonly OrcaEnvironmentRecord[]) : [];
        hosts = mergeOrcaEnvironmentsIntoHosts(hosts, envs);
      } catch {}
    }
    const result: CliHostsRes = { hosts };
    if (envState.cacheEpoch === epoch && environmentsConfigFingerprint() === stamp) envState.cliHostsCache = { atMs: Date.now(), stamp, epoch, result };
    return result;
  } catch (err) {
    const missing = err instanceof Error && "code" in err && err.code === "ENOENT";
    return { hosts: [], error: missing ? "orca_cli_missing" : "host_list_failed" };
  }
}
