import { normalizeVersion } from "../../../../kernel/utils.js";
import type { CliInstalled, HostClient } from "../client.js";
import type { PairedAccess } from "./access.js";

/** The OwlGate CLI on another host: whether it answers, and its installation. */
export async function ping(host: PairedAccess): ReturnType<HostClient["ping"]> {
  try {
    const { ok, output, error } = await host.run(["version"]), version = ok ? output?.data?.["version"] : null;
    return { ok, version: typeof version === "string" ? normalizeVersion(version) : null, ...(error ? { error } : {}) };
  } catch (err) { return { ok: false, version: null, error: err instanceof Error ? err.message : String(err) }; }
}

export async function installCli(host: PairedAccess): Promise<CliInstalled> {
  const { ok, message } = await host.installCli();
  return ok ? { ok, message, isPreserved: /preserved|已保留/i.test(message) } : { ok: false, error: message };
}
