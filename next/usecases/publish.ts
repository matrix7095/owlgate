import { OWLGATE_REVIEW_CONTEXT, resolveRepoForgePort } from "../adapters/forge/status-port.js";
import { resolveV1StateDir } from "../adapters/sqlite/paths.js";
import type { CommitStatusState, ForgeKind, ForgePort } from "../ports/forge.js";
import type { RuntimeContext } from "./runtime.js";

/** The commit status on the forge. It reports a verdict and never decides one, so a forge that fails does not fail the command. */
export interface ForgeStatusWriteSummary { readonly written: boolean; readonly kind: ForgeKind; readonly state: CommitStatusState; readonly message?: string }

const UNAVAILABLE: ForgePort = { kind: "generic-git", setCommitStatus: async () => ({ ok: false, message: "forge unavailable" }), getPullRequest: async () => null };

export async function resolveForgeSafe(ctx: RuntimeContext, repoRoot: string): Promise<ForgePort> {
  if (ctx.forge) return ctx.forge;
  try { return (await resolveRepoForgePort(repoRoot, undefined, { cacheDir: resolveV1StateDir(ctx) })).forge; }
  catch { return UNAVAILABLE; }
}

export async function writeCommitStatusSafe(forge: ForgePort, sha: string, state: CommitStatusState, description: string): Promise<ForgeStatusWriteSummary> {
  const { kind } = forge;
  try {
    const { ok, message } = await forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state, description });
    return { written: ok, kind, state, ...(message ? { message } : {}) };
  } catch (err) { return { written: false, kind, state, message: err instanceof Error ? err.message : String(err) }; }
}
