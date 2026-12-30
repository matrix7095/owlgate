import { isDeepStrictEqual } from "node:util";
import { checkOverlay } from "../../../../adapters/fs/policy-file.js";
import { evaluateGlobalLayer, type GlobalInput, reapplyGlobalLayer } from "../../../../adapters/fs/policy.js";
import { compact } from "../../../../kernel/compact.js";
import { normRepoPathKey } from "../../../../kernel/path-key.js";
import { extractRoundRiskDetails } from "../../../../kernel/round-outcome.js";
import { isPlainObject } from "../../../../kernel/utils.js";
import { m } from "../../i18n/index.js";
import { PLUGIN_VERSION } from "../../plugin-version.js";
import { type PolicyScope, summarizeLoadedPolicy } from "../../policy/scoped.js";
import { cleanPolicyFieldSources, cleanRubricFieldSources, emptyPolicySummary, parsePolicyObject, type PolicyOrigin } from "../../policy/summary.js";
import type { PolicyConflictKind, PolicySummaryView, PolicyTestView } from "../../views/policy.js";
import type { PolicyChange, PolicyPromotion, PolicyTarget } from "../client.js";
import type { RemoteCliResult } from "../types.js";
import type { PairedAccess } from "./access.js";
import { type Data, objectOf, oneOf, text, textsOf } from "./fields.js";

/** The policy of another host: what its CLI says about it, and the commands that change it. */
const textOrNull = (v: unknown): string | null | undefined => (typeof v === "string" || v === null ? v : undefined);

function readLayers(raw: unknown): PolicyOrigin["layers"] {
  const layers = compact({ global: textOrNull(objectOf(raw)["global"]), repo: textOrNull(objectOf(raw)["repo"]) });
  return Object.keys(layers).length > 0 ? layers : undefined;
}
const readHashes = (raw: unknown): PolicyOrigin["hashes"] => (isPlainObject(raw) ? { global: textOrNull(raw["global"]) ?? null, repo: textOrNull(raw["repo"]) ?? null } : undefined);

/** The policy that counts for a repository there. Null when this plugin cannot read it. */
export function readPolicyReply(raw: unknown): PolicySummaryView | null {
  if (!isPlainObject(raw)) return null;
  const file = text(raw["path"]), path = file ?? ".owlgate/policy.yaml", layers = readLayers(raw["layers"]), hashes = readHashes(raw["hashes"]), source = oneOf(raw["source"], ["repo", "global"]) ?? "default";
  if (raw["ok"] !== false) return parsePolicyObject(raw["policy"], source, path, { layers, fieldSources: cleanPolicyFieldSources(raw["fieldSources"]), rubricFieldSources: cleanRubricFieldSources(raw["rubricFieldSources"]), hashes });
  // The panel must still know that the repository has a policy of its own, or it would offer to make one.
  const repo = layers?.repo ?? (source === "repo" ? file : null);
  return { ...emptyPolicySummary("error", path, text(raw["error"]) ?? "Policy config error"), ...compact({ layers: repo ? { ...layers, repo } : layers, hashes }) };
}

/** The owner's own policy there. Null for an older CLI, which does not know this scope and answers with another one. */
export function readGlobalPolicyReply(raw: unknown): PolicySummaryView | null {
  if (!isPlainObject(raw) || raw["scope"] !== "global") return null;
  const path = text(raw["path"]), exists = raw["exists"], layer = raw["layer"];
  const hashes = readHashes(raw["hashes"]), hash = text(raw["hash"]) ?? hashes?.global ?? null;
  const failed = (error?: string | null, file = path) => ({ ...emptyPolicySummary("error", file ?? "", error ?? "Unable to verify global policy"), hashes: { global: hash, repo: null } });
  const effective = objectOf(raw["effective"]);
  if (effective["ok"] === false) return { ...failed(text(effective["error"]), text(effective["path"]) ?? path), validationSource: "host" };
  if (raw["ok"] === false) return { ...failed(text(raw["error"])), validationSource: "host" };
  if (("ok" in raw && raw["ok"] !== true) || raw["error"] || (hashes && hashes.global !== hash)) return failed();
  if (!path || !isPlainObject(layer) || exists !== Boolean(hash) || (!exists && Object.keys(layer).length)) return failed();
  const input = hash ? { path, parsed: checkOverlay({ ok: true, parsed: layer, sha256: hash }, path, "global") } : null;
  if ("effective" in raw) return readCheckedGlobal(effective, hash, input) ?? failed();
  // A scoped CLI predating the host result sent just the inspected layer.
  const loaded = evaluateGlobalLayer(input);
  return { ...summarizeLoadedPolicy(loaded), hashes: { global: hash, repo: null }, validationSource: "local" };
}

function readCheckedGlobal(effective: Data, hash: string | null, input: GlobalInput | null): PolicySummaryView | null {
  const global = input?.path ?? null, layers = effective["layers"], hashes = objectOf(effective["hashes"]);
  if (effective["ok"] !== true || effective["source"] !== (hash ? "global" : "default") || !text(effective["path"]) || effective["error"]) return null;
  if (hashes["global"] !== hash || hashes["repo"] !== null || !isPlainObject(layers) || layers["repo"] != null || (layers["global"] ?? null) !== global) return null;
  const replay = reapplyGlobalLayer(input, effective["policy"]);
  if (!replay || !isDeepStrictEqual(replay.merged, effective["policy"])) return null;
  if (!isDeepStrictEqual(replay.fieldSources, effective["fieldSources"]) || !isDeepStrictEqual(replay.rubricFieldSources, effective["rubricFieldSources"])) return null;
  const policy = readPolicyReply(effective);
  if (!policy || (global && policy.path !== global)) return null;
  return { ...policy, layers: { global, repo: null }, validationSource: "host" };
}

export async function showPolicy(host: PairedAccess, scope: PolicyScope, repoRoot: string | null): Promise<{ readonly ok: boolean; readonly policy: PolicySummaryView; readonly error?: string }> {
  const failed = (error: string) => ({ ok: false, policy: emptyPolicySummary("error", "", error), error }), isGlobal = scope === "global";
  const res = await host.run(["config", "show", "--scope", isGlobal ? "global" : "effective", ...(!isGlobal && repoRoot ? ["--repo-root", repoRoot] : [])]), data = res.output?.data;
  if (isGlobal && !res.ok && res.output?.error?.code === "POLICY_CONFIG_ERROR") {
    const policy = readGlobalPolicyReply(res.output.error.details);
    if (policy?.source === "error") return { ok: false, policy, ...compact({ error: policy.error }) };
  }
  if (!res.ok || !data) return failed(res.error ?? `Failed to load policy from remote ${host.name}`);
  const policy = isGlobal ? readGlobalPolicyReply(data) : readPolicyReply({ ok: true, ...data });
  if (!policy) return failed(isGlobal ? `Remote ${host.name} CLI is outdated and does not support global default policy; upgrade CLI to v${PLUGIN_VERSION}.` : `Unable to parse policy payload returned by remote ${host.name}`);
  return isGlobal ? { ok: policy.source !== "error", policy, ...(policy.error ? { error: policy.error } : {}) } : { ok: true, policy };
}

const flag = (name: string, value: string | null | undefined): readonly string[] => (value ? [name, value] : []);
const targetArgs = ({ scope, repoRoot, expectHash, expectPath }: PolicyTarget): readonly string[] =>
  [...flag("--repo-root", scope === "repo" ? repoRoot : null), ...flag("--expect-hash", expectHash), ...flag("--expect-path", scope === "repo" ? expectPath : null)];
const seenFile = ({ scope, repoRoot, expectPath }: PolicyTarget): SeenFile | null => (scope === "repo" ? { repoRoot, path: expectPath } : null);

/** A CLI from before the scopes knows no `--scope`, so the caller leaves it out when the request had none. */
export const savePolicy = (host: PairedAccess, change: PolicyTarget & { readonly patch: object; readonly isScopeImplied?: boolean }): Promise<PolicyChange> =>
  changePolicy(host, ["config", "set", ...(change.isScopeImplied ? [] : ["--scope", change.scope]), ...targetArgs(change), "--patch", JSON.stringify(change.patch)], `Failed to save policy on remote ${host.name}`, seenFile(change));
export const unsetPolicy = (host: PairedAccess, change: PolicyTarget & { readonly keys: readonly string[] }): Promise<PolicyChange> =>
  changePolicy(host, ["config", "unset", "--scope", change.scope, ...targetArgs(change), ...change.keys], `Failed to reset inheritance on remote ${host.name}`, seenFile(change));
export const promotePolicy = (host: PairedAccess, { repoRoot, keys, expectRepoHash, expectGlobalHash, expectRepoPath }: PolicyPromotion): Promise<PolicyChange> => changePolicy(
  host, ["config", "promote", "--repo-root", repoRoot, ...flag("--expect-repo-hash", expectRepoHash), ...flag("--expect-global-hash", expectGlobalHash), ...flag("--expect-repo-path", expectRepoPath), ...keys],
  `Failed to promote to global default on remote ${host.name}`, { repoRoot, path: expectRepoPath },
);

interface SeenFile { readonly repoRoot: string | null; readonly path: string | undefined }
async function changePolicy(host: PairedAccess, args: readonly string[], failure: string, seen: SeenFile | null): Promise<PolicyChange> {
  if (seen && await isOtherFile(host, seen)) return conflict(host, "target_path");
  const res = await host.run(args);
  if (res.ok) return readChange(objectOf(res.output?.data));
  if (res.output?.error?.code !== "POLICY_CONFLICT" && !res.error?.includes("POLICY_CONFLICT")) return { ok: false, error: res.error ?? failure };
  return conflict(host, res.error?.includes("Policy target changed") ? "target_path" : "content_hash");
}
/** An older CLI does not know `--expect-path`, so the file is also compared here first. */
async function isOtherFile(host: PairedAccess, { repoRoot, path }: SeenFile): Promise<boolean> {
  if (!repoRoot || !path?.trim()) return false;
  const reply = await host.run(["config", "path", "--scope", "repo", "--repo-root", repoRoot]).catch(() => null), actual = reply?.ok ? text(reply.output?.data?.["path"]) : null;
  return actual !== null && normRepoPathKey(actual) !== normRepoPathKey(path);
}
const conflict = ({ locale }: PairedAccess, conflictKind: PolicyConflictKind): PolicyChange =>
  ({ ok: false, conflict: true, conflictKind, error: conflictKind === "target_path" ? m.worker_target_conflict({}, locale) : m.notice_conflict_reloaded({}, locale) });
function readChange({ hash, globalHash, repoHash, path, globalPath, repoPath, policy }: Data): PolicyChange {
  const textOf = (v: unknown) => textOrNull(v) ?? undefined;
  return {
    ok: true, ...compact({
      hash: textOf(hash), globalHash: textOf(globalHash), repoHash: textOrNull(repoHash), path: textOf(path), globalPath: textOf(globalPath), repoPath: textOf(repoPath), policy: policy && typeof policy === "object" ? policy : undefined,
    }),
  };
}

export async function testPolicy(host: PairedAccess, repoRoot: string): Promise<PolicyTestView> {
  const res: RemoteCliResult = await host.run(["policy", "test", "--repo-root", repoRoot]), data = res.output?.data;
  if (!res.ok || !data) return { ok: false, error: res.error ?? `Policy test failed on remote ${host.name}` };
  const textOf = (key: string) => textOrNull(data[key]) ?? undefined, { ruleIndex, crossFamily } = data;
  return {
    ok: true, ...compact({
      action: textOf("action"), reason: textOf("reason"), agent: textOf("agent"), model: textOf("model"), effort: textOf("effort"), family: textOf("family"),
      ruleIndex: typeof ruleIndex === "number" || ruleIndex === null ? ruleIndex : undefined, crossFamily: typeof crossFamily === "boolean" || crossFamily === null ? crossFamily : undefined,
    }), ...readRisk(data),
  };
}
function readRisk(data: Data): Partial<PolicyTestView> {
  const found = extractRoundRiskDetails(data), { reviewBlocking } = data, list = (key: string) => (Array.isArray(data[key]) ? textsOf(data[key]) : undefined);
  if (!found) return compact({ risk: oneOf(data["risk"], ["L0", "L1", "L2"]), reviewBlocking: typeof reviewBlocking === "boolean" ? reviewBlocking : undefined, riskRuleIds: list("riskRuleIds"), riskReasons: list("riskReasons"), matchedFiles: list("matchedFiles") });
  const { tier, ruleIds, reasons, matches, matchedFiles } = found;
  return { risk: tier, reviewBlocking: found.reviewBlocking, riskRuleIds: ruleIds, riskReasons: reasons, riskMatches: matches, riskWarnings: matches.filter((match) => match.reviewMode === "warn"), matchedFiles };
}
