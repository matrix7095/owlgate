import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isPlainObject } from "../../kernel/utils.js";

/** The hosts that Orca is paired with, from its own file. Reading it is much faster than asking Orca. */
export interface OrcaEnvironmentRecord { readonly id?: string; readonly name?: string; readonly runtimeId?: string }

function environmentsFile(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const file = "orca-environments.json", userData = env["ORCA_USER_DATA_PATH"]?.trim();
  if (userData) return join(userData, file);
  if (platform === "win32") return join(env["APPDATA"] ?? join(home, "AppData", "Roaming"), "orca", file);
  return platform === "darwin" ? join(home, "Library", "Application Support", "orca", file) : join(env["XDG_CONFIG_HOME"] ?? join(home, ".config"), "orca", file);
}

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
/** Null when there is no such file or it cannot be read. */
function readRows(path: string): readonly Record<string, unknown>[] | null {
  try {
    const file: unknown = JSON.parse(readFileSync(path, "utf8")), rows = isPlainObject(file) ? file["environments"] : null;
    return Array.isArray(rows) ? rows.filter(isPlainObject) : null;
  } catch { return null; }
}

/** Changes when a host is added, removed or moved, and not when Orca only writes the file again. */
export function environmentsConfigFingerprint(path = environmentsFile()): string | null {
  const rows = readRows(path)?.map(({ id, name, runtimeId, preferredEndpointId, endpoints }) => ({
    id: textOf(id), name: textOf(name), runtimeId: textOf(runtimeId), preferredEndpointId: textOf(preferredEndpointId),
    endpoints: (Array.isArray(endpoints) ? endpoints : []).map((entry) => (isPlainObject(entry) ? textOf(entry["endpoint"]) : "")).filter(Boolean).sort(),
  })).sort((a, b) => a.id.localeCompare(b.id) || a.name.localeCompare(b.name));
  return rows ? createHash("sha256").update(JSON.stringify(rows)).digest("hex") : null;
}

export const toEnvironment = (row: Readonly<Record<string, unknown>>): OrcaEnvironmentRecord => {
  const id = textOf(row["id"]), name = textOf(row["name"]), runtimeId = textOf(row["runtimeId"]);
  return { ...(name ? { name } : {}), ...(id ? { id } : {}), ...(runtimeId ? { runtimeId } : {}) };
};
export const readOrcaEnvironmentsFile = (path = environmentsFile()): readonly OrcaEnvironmentRecord[] => (readRows(path) ?? []).map(toEnvironment).filter(({ name }) => name);
