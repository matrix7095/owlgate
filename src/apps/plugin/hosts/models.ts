import { rowsIn, type RunOrcaJson } from "../../../adapters/orca-cli/async.js";
import { extractExecErrorDetail } from "../../../adapters/orca-cli/failure.js";
import { parseInstalledAgents, parseWorktreeAgents, resolveOrcaCliBin } from "../../../adapters/orca-cli/index.js";
import { parseModel } from "../../../adapters/orca-cli/replies.js";
import { isSupportedGateAgent } from "../../../kernel/model-family.js";
import { isPlainObject } from "../../../kernel/utils.js";
import type { OrcaWorktreeAgent } from "../../../ports/orca.js";
import { escapeRegExp } from "./frames.js";
import { currentEpoch, isOver, isTransportOff, runOrcaJson } from "./lifetime.js";
import { runMarked, runMarkedOnce } from "./marked-command.js";
import { pairedHost } from "./paired-host.js";
import { cliShell, hostApiShell } from "./remote-shell.js";
import { buildModelsCommand } from "./scripts/models.js";
import { MODELS_TITLE } from "./sweep.js";
import type { HostApiRemoteContext, ModelOptionView } from "./types.js";
import { findWorkspace, resolvePairedEnvViaHostApi } from "./workspaces.js";

/** The agents and models that Orca offers on a host. An agent whose models cannot be read gives a warning, and the others are still listed. */
const PROBE_MS = 60_000, HOST_API_POLL_MS = 200, CLI_POLL_MS = 250, AGENTS_MS = 10_000;
const FALLBACK_AGENTS = ["claude", "codex"];

export interface OrcaModelListRaw { readonly ok?: boolean; readonly error?: unknown; readonly result?: { readonly models?: ReadonlyArray<Record<string, unknown>> } }
export interface ModelCatalog { readonly models: readonly ModelOptionView[]; readonly warnings?: readonly string[]; readonly error?: string }

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
export function parseOrcaModelList(agent: string, { ok, result }: OrcaModelListRaw): ModelOptionView[] {
  const models = new Map<string, ModelOptionView>();
  for (const row of ok ? result?.models ?? [] : []) {
    const parsed = parseModel(agent, { ...row, id: textOf(row["id"]) || textOf(row["resolvedModel"]) }), label = row["label"];
    if (parsed && !models.has(parsed.model)) models.set(parsed.model, { id: `${agent}/${parsed.model}`, ...parsed, ...(typeof label === "string" ? { label } : {}) });
  }
  return [...models.values()];
}

/** Names the agent once, also when Orca has already put its name in front. */
export function formatModelCatalogWarning(agent: string, message: string): string {
  const name = agent.trim(), text = message.trim();
  return name ? `${name}: ${text.replace(new RegExp(`^(?:${escapeRegExp(name)}\\s*[:：]\\s*)+`, "i"), "").trim() || "model_catalog_unavailable"}` : text;
}
const errorOf = (error: unknown): string => {
  if (typeof error === "string") return error;
  return isPlainObject(error) && typeof error["message"] === "string" ? error["message"] : "orca agent models failed";
};
const toCatalog = (models: readonly ModelOptionView[], warnings: readonly string[]): ModelCatalog => (warnings.length > 0 ? { models, warnings, error: warnings.join("; ") } : { models });

function readProbe(jsonText: string): ModelCatalog | null {
  const reply: unknown = JSON.parse(jsonText);
  if (!isPlainObject(reply)) return null;
  const { instErr, agents, modelsByAgent } = reply, warnings = instErr && typeof instErr === "string" ? [formatModelCatalogWarning("orca", instErr)] : [], models: ModelOptionView[] = [];
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (typeof agent !== "string") continue;
    const list: unknown = isPlainObject(modelsByAgent) ? modelsByAgent[agent] : null;
    if (isPlainObject(list) && list["ok"]) models.push(...parseOrcaModelList(agent, list));
    else warnings.push(formatModelCatalogWarning(agent, errorOf(isPlainObject(list) ? list["error"] : null)));
  }
  return toCatalog(models, warnings);
}

/** Null for `environment` is this host. */
export async function listModelsViaOrca(environment: string | null, orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJson = runOrcaJson, context: HostApiRemoteContext = {}): Promise<ModelCatalog> {
  const startEpoch = currentEpoch();
  if (environment && isTransportOff()) return { models: [] };
  const probed = environment ? await probeViaHostApi(environment, startEpoch, context) ?? await probeViaCli(environment, startEpoch, orcaBin, runJson) : null;
  if (probed) return probed;
  if (environment && pairedHost(environment).isLimited) return toCatalog([], [formatModelCatalogWarning("orca", "Orca limits the commands for this host. Try again later.")]);
  return isOver(startEpoch) ? { models: [] } : askEachAgent(environment, orcaBin, runJson);
}

async function probeViaHostApi(envName: string, startEpoch: number, { hostApi, envId, runtimeId }: HostApiRemoteContext): Promise<ModelCatalog | null> {
  const found = hostApi ? await resolvePairedEnvViaHostApi(hostApi, envName, envId, undefined, { runtimeId }) : null;
  if (!hostApi || !found?.ok) return null;
  const host = pairedHost(envName), shell = hostApiShell(host, hostApi, found.wt, { startEpoch, isReadOnly: true });
  const result = await host.enqueue(async () => (isOver(startEpoch) ? null : runMarked(shell, (nonce) => ({ create: buildModelsCommand(shell.isWindows, nonce) }), { timeoutMs: PROBE_MS, pollIntervalMs: HOST_API_POLL_MS }, true)), "high", true);
  return result?.frame?.ok ? readProbe(result.frame.jsonText) : null;
}

/** In a terminal and a queue of its own, because it takes up to a minute. */
async function probeViaCli(envName: string, startEpoch: number, orcaBin: string, runJson: RunOrcaJson): Promise<ModelCatalog | null> {
  const host = pairedHost(envName);
  return host.modelQueue.add(async () => {
    if (isOver(startEpoch)) return null;
    const { workspace } = await findWorkspace(envName, { orcaBin, runJson });
    if (!workspace || isOver(startEpoch)) return null;
    const shell = cliShell(host, workspace, { orcaBin, runJson, startEpoch, reuse: false });
    const result = await runMarkedOnce(shell, (nonce) => ({ create: buildModelsCommand(shell.isWindows, nonce) }), { timeoutMs: PROBE_MS, pollIntervalMs: CLI_POLL_MS }, { title: MODELS_TITLE });
    return result?.frame?.ok && !isOver(startEpoch) ? readProbe(result.frame.jsonText) : null;
  }, "low").catch(() => null);
}

async function askEachAgent(environment: string | null, orcaBin: string, runJson: RunOrcaJson): Promise<ModelCatalog> {
  const where = environment ? ["--environment", environment] : [], [installedMs, modelsMs] = environment ? [25_000, 60_000] : [15_000, 45_000], warnings: string[] = [];
  const warn = (agent: string, message: string) => { warnings.push(formatModelCatalogWarning(agent, message)); };
  let agents = FALLBACK_AGENTS;
  try {
    const reply = await runJson(orcaBin, ["agent", "installed", ...where], installedMs), rows = rowsIn(reply, "agents");
    if (reply["ok"] && rows) agents = [...new Set(rows.map(({ id }) => textOf(id)).filter(isSupportedGateAgent))];
    else if (reply["ok"] === false) warn("orca", extractExecErrorDetail(reply["error"] ?? "agent installed failed"));
  } catch (err) { warn("orca", extractExecErrorDetail(err)); }
  const lists = await Promise.all(agents.map(async (agent) => {
    try {
      const reply = await runJson(orcaBin, ["agent", "models", "--agent", agent, ...where], modelsMs) as OrcaModelListRaw;
      if (!reply.ok) warn(agent, errorOf(reply.error));
      return parseOrcaModelList(agent, reply);
    } catch (err) {
      warn(agent, extractExecErrorDetail(err));
      return [];
    }
  }));
  return toCatalog(lists.flat(), warnings);
}

/** The agents of this host, and the ones in a worktree of it. Empty when Orca does not answer. */
export async function listInstalledOrcaAgentsAsync(orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJson = runOrcaJson): Promise<readonly { readonly id: string; readonly name: string }[]> {
  const agents = await runJson(orcaBin, ["agent", "installed"], AGENTS_MS).then((reply) => parseInstalledAgents(JSON.stringify(reply)), () => []);
  return agents.filter(({ id }) => id.trim()).map(({ id, name }) => ({ id: id.trim(), name: name.trim() || id.trim() }));
}
export const listWorktreeAgentsAsync = (worktree = "current", orcaBin = resolveOrcaCliBin(), runJson: RunOrcaJson = runOrcaJson): Promise<readonly OrcaWorktreeAgent[]> =>
  runJson(orcaBin, ["agent", "list", "--worktree", worktree], AGENTS_MS).then((reply) => parseWorktreeAgents(JSON.stringify(reply)), () => []);
