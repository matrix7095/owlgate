import { runOrca, resultOf, rowsIn } from "../../../adapters/orca-cli/async.js";
import { environmentsConfigFingerprint, type OrcaEnvironmentRecord, readOrcaEnvironmentsFile, toEnvironment } from "../../../adapters/orca-cli/environments.js";
import { resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { PAIRED_ENV_PREFIX } from "../host-key.js";
import { runOrcaJson } from "./lifetime.js";
import type { CliHostsRes, OrcaCliHostEntry } from "./types.js";

/** Which hosts there are: this one, and those that Orca is paired with. */
const CACHE_TTL_MS = 120_000, TIMEOUT_MS = 6_000;

let known: { readonly atMs: number; readonly stamp: string | null; readonly result: CliHostsRes } | null = null, epoch = 0;
/** A list that is being read now is not stored either. */
export function forgetHostList(): void { [known, epoch] = [null, epoch + 1]; }

const pairedEntry = (name: string, { id, runtimeId, platform }: { readonly id?: string | undefined; readonly runtimeId?: string | undefined; readonly platform?: string | undefined }): OrcaCliHostEntry => ({
  hostId: `${PAIRED_ENV_PREFIX}${name}`, label: name, kind: "environment", envName: name,
  ...(id ? { envId: id } : {}), ...(runtimeId ? { runtimeId } : {}), ...(platform ? { platform } : {}),
});

export function parseOrcaHostListJson(rawJson: string): readonly OrcaCliHostEntry[] {
  const reply: unknown = JSON.parse(rawJson), rows = isPlainObject(reply) && reply["ok"] !== false ? resultOf(reply)?.["hosts"] : null;
  if (!Array.isArray(rows)) throw new Error("Invalid Orca host list");
  return rows.filter(isPlainObject).flatMap((row): readonly OrcaCliHostEntry[] => {
    const text = (key: string) => (typeof row[key] === "string" ? row[key] : undefined), name = text("name"), machine = text("machineName"), platform = text("platform");
    if (row["kind"] === "local") return [{ hostId: "local", label: machine ? `Local (${machine})` : "Local", kind: "local", ...(platform ? { platform } : {}) }];
    return row["kind"] === "environment" && name ? [pairedEntry(name, { id: text("id"), runtimeId: text("runtimeId"), platform })] : [];
  });
}

/** Adds the hosts that are missing, and the ids that a known host lacks. A renamed host is found by its id. */
export function mergeOrcaEnvironmentsIntoHosts(baseHosts: readonly OrcaCliHostEntry[], environments: readonly OrcaEnvironmentRecord[]): OrcaCliHostEntry[] {
  const hosts = [...baseHosts], byName = new Map(hosts.map(({ hostId }, i) => [hostId.toLowerCase(), i])), byId = new Map(hosts.flatMap(({ envId }, i) => (envId ? [[envId, i] as const] : [])));
  for (const { name, id, runtimeId } of environments) {
    if (!name) continue;
    const entry = pairedEntry(name, { id, runtimeId }), key = entry.hostId.toLowerCase(), index = byName.get(key) ?? (id ? byId.get(id) : undefined) ?? hosts.length, host = hosts[index];
    const merged = host ? { ...host, ...(id && !host.envId ? { envId: id } : {}), ...(runtimeId && !host.runtimeId ? { runtimeId } : {}) } : entry;
    hosts[index] = merged;
    if (!host) byName.set(key, index);
    if (merged.envId) byId.set(merged.envId, index);
  }
  return hosts;
}

async function readHosts(orcaBin: string): Promise<CliHostsRes> {
  const { stdout } = await runOrca(orcaBin, ["host", "list", "--json"], TIMEOUT_MS), fromFile = readOrcaEnvironmentsFile();
  const hosts = mergeOrcaEnvironmentsIntoHosts(parseOrcaHostListJson(stdout), fromFile);
  if (fromFile.length > 0 && hosts.every((host) => host.kind === "local" || (host.runtimeId && host.envId))) return { hosts };
  const reply = await runOrcaJson(orcaBin, ["environment", "list"], TIMEOUT_MS).catch(() => null);
  return { hosts: mergeOrcaEnvironmentsIntoHosts(hosts, (rowsIn(reply, "environments") ?? []).map(toEnvironment)) };
}

export async function discoverOrcaCliHostsAsync(orcaBin = resolveOrcaCliBin(), { force = false }: { readonly force?: boolean } = {}): Promise<CliHostsRes> {
  if (force) forgetHostList();
  const stamp = environmentsConfigFingerprint(), startEpoch = epoch;
  if (known && known.stamp === stamp && Date.now() - known.atMs < CACHE_TTL_MS) return known.result;
  try {
    const result = await readHosts(orcaBin);
    if (epoch === startEpoch && environmentsConfigFingerprint() === stamp) known = { atMs: Date.now(), stamp, result };
    return result;
  } catch (err) { return { hosts: [], error: (err as NodeJS.ErrnoException).code === "ENOENT" ? "orca_cli_missing" : "host_list_failed" }; }
}
