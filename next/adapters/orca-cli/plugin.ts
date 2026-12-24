import { isPlainObject } from "../../kernel/utils.js";
import { runAsync } from "../process.js";
import { resolveOrcaCliBin } from "./bin.js";
import { resolveOrcaExecSpec } from "./program.js";

/** OwlGate as a plugin that Orca has installed on this host. */
const LIST_TIMEOUT_MS = 8_000, UPDATE_TIMEOUT_MS = 60_000, APPROVAL_NEEDED = 3;
const SAFE_PLUGIN_KEY_RE = /^[A-Za-z0-9._-]+$/;

export interface InstalledOwlGatePlugin { readonly key: string; readonly version?: string | null; readonly isDev: boolean; readonly source?: string | null; readonly status?: string | null }
export interface PluginUpdateOutcome {
  readonly status: "updated" | "up_to_date" | "approval_required" | "dev_install" | "unsupported" | "error";
  readonly pluginKey: string; readonly command: string; readonly approvalCommand?: string; readonly detail?: string;
}

/** The first of the fields that holds text, also when it is empty. */
const textIn = (item: Readonly<Record<string, unknown>>, ...names: readonly string[]): string | null => {
  const found = names.map((name) => item[name]).find((value) => typeof value === "string");
  return typeof found === "string" ? found.trim() : null;
};
function rowsOf(raw: unknown): readonly unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!isPlainObject(raw)) return [];
  const { plugins, result } = raw;
  return Array.isArray(plugins) ? plugins : isPlainObject(result) && Array.isArray(result["plugins"]) ? result["plugins"] : [];
}

export function parseInstalledOwlGatePlugin(raw: unknown): InstalledOwlGatePlugin | null {
  for (const item of rowsOf(raw).filter(isPlainObject)) {
    const id = textIn(item, "id", "pluginId") ?? "", key = textIn(item, "key", "pluginKey") ?? id, isOwlGate = (name: string | null) => name?.toLowerCase() === "owlgate";
    if (!SAFE_PLUGIN_KEY_RE.test(key) || !(isOwlGate(id) || isOwlGate(key) || key.toLowerCase().endsWith(".owlgate") || isOwlGate(textIn(item, "name")))) continue;
    const source = textIn(item, "source", "installKind"), status = textIn(item, "status");
    return { key, version: textIn(item, "version"), isDev: item["dev"] === true || item["isDev"] === true || [source, status].some((word) => word?.toLowerCase() === "dev"), source, status };
  }
  return null;
}

/** Orca changed how it names the command that approves the update, so every known form is read. */
function readApproveCommand(pluginKey: string, error: Readonly<Record<string, unknown>> | null, text: string): string | undefined {
  const data = isPlainObject(error?.["data"]) ? error["data"] : {}, command = textIn(data, "command");
  const given = textIn(data, "approveCommand") || (command?.includes("--approve") ? command : null);
  if (given) return given;
  const fingerprint = textIn(data, "fingerprint") || textIn(data, "approvalFingerprint") || (/--approve\s+([A-Za-z0-9._:-]+)/.exec(text)?.[1] ?? /\b(ap1-[A-Za-z0-9._-]+)\b/.exec(text)?.[1]);
  return fingerprint ? `orca plugin update ${pluginKey} --approve ${fingerprint}` : undefined;
}

function parseJson(text: string): Record<string, unknown> | null {
  if (!text.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch { return null; }
}

export function parsePluginUpdateOutcome(exitCode: number, stdout: string, stderr: string, pluginKey: string): PluginUpdateOutcome {
  const command = `orca plugin update ${pluginKey}`, reply = parseJson(stdout.trim()), error = isPlainObject(reply?.["error"]) ? reply["error"] : null;
  const code = textIn(error ?? {}, "code"), message = textIn(error ?? {}, "message"), text = `${message ?? ""}\n${stderr}\n${stdout}`, said = message || stderr.trim();
  if (exitCode === APPROVAL_NEEDED || code === "approval_required" || code === "approval_stale" || /approval_required|approval_stale|--approve\s+/i.test(text)) {
    const approvalCommand = readApproveCommand(pluginKey, error, text);
    return { status: "approval_required", pluginKey, command, ...(approvalCommand ? { approvalCommand } : {}), detail: said || "Additional plugin approval required." };
  }
  if (/plugin service is not available|unknown command/i.test(text)) return { status: "unsupported", pluginKey, command, detail: said || "Plugin update command unavailable." };
  if (exitCode === 0 && reply?.["ok"] !== false) {
    const result = isPlainObject(reply?.["result"]) ? reply["result"] : {}, isCurrent = result["updated"] === false || result["alreadyUpToDate"] === true || /already up to date/i.test(stdout);
    return { status: isCurrent ? "up_to_date" : "updated", pluginKey, command };
  }
  return { status: "error", pluginKey, command, detail: message || stderr.split(/\r?\n/).find((line) => line.trim())?.trim() || `orca plugin update exited with code ${exitCode}` };
}

/** Not bound to the life of the plugin: an update that has begun runs to its end, also when it restarts the plugin. */
async function callPlugins(orcaBin: string, args: readonly string[], timeoutMs: number): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const { file, args: argv, env } = resolveOrcaExecSpec(orcaBin, ["plugin", ...args, "--environment", "local", "--json"]), { exitCode, stdout, stderr, startError } = await runAsync(file, argv, { timeoutMs, env });
  return { exitCode: typeof exitCode === "number" ? exitCode : 1, stdout, stderr: stderr || (stdout ? "" : startError ?? "") };
}

export async function inspectLocalOwlGatePluginAsync(orcaBin = resolveOrcaCliBin()): Promise<InstalledOwlGatePlugin | null> {
  const { exitCode, stdout } = await callPlugins(orcaBin, ["list"], LIST_TIMEOUT_MS), reply = exitCode === 0 ? parseJson(stdout.trim()) : null;
  return reply && reply["ok"] !== false ? parseInstalledOwlGatePlugin(reply) : null;
}

export async function updateLocalOwlGatePluginAsync(pluginKey: string, orcaBin = resolveOrcaCliBin()): Promise<PluginUpdateOutcome> {
  const key = pluginKey.trim(), { exitCode, stdout, stderr } = await callPlugins(orcaBin, ["update", key], UPDATE_TIMEOUT_MS);
  return parsePluginUpdateOutcome(exitCode, stdout, stderr, key);
}
