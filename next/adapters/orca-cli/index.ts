import type { OrcaAgentInfo, OrcaAgentQuotaSnapshot, OrcaModelInfo, OrcaWorktreeAgent } from "../../ports/orca.js";
import { defaultOrcaExec, type OrcaExecFn } from "./bin.js";
import { parseOrcaRateLimits } from "./rate-limits.js";
import { parseInstalledAgents, parseWorktreeAgents } from "./replies.js";

export * from "./bin.js";
export * from "./commands.js";
export { OrcaCliPort, type OrcaCliPortOptions } from "./port.js";
export { parseOrcaRateLimits } from "./rate-limits.js";
export * from "./receipt.js";
export { parseAgentModels, parseAgentModelsOutcome, parseInstalledAgents, parseOrcaInboxMessages, parseWorktreeAgents } from "./replies.js";
export type ModelCatalogEntry = OrcaModelInfo;

export function listInstalledOrcaAgents(environment?: string, execFn: OrcaExecFn = defaultOrcaExec): readonly OrcaAgentInfo[] {
  try { return parseInstalledAgents(execFn(["agent", "installed", ...(environment ? ["--environment", environment] : []), "--json"]) ?? ""); } catch { return []; }
}

export const listOrcaWorktreeAgents = (worktree = "current", execFn: OrcaExecFn = defaultOrcaExec): readonly OrcaWorktreeAgent[] =>
  parseWorktreeAgents(execFn(["agent", "list", "--worktree", worktree, "--json"]) ?? "");
export const fetchOrcaRateLimits = (execFn: OrcaExecFn = defaultOrcaExec): readonly OrcaAgentQuotaSnapshot[] => parseOrcaRateLimits(execFn(["account", "list", "--json"]) ?? "");
