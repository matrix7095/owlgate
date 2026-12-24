import { type OwlGatePolicy, validateOwlGatePolicy } from "../../../contracts/index.js";
import { compact } from "../../../kernel/compact.js";
import { resolveDelegationConfig } from "../../../kernel/delegation.js";
import { DEFAULT_CROSS_FAMILY_CONFIG, DEFAULT_REVIEW_CONFIG, resolveCrossFamilyConfig, resolveOracleConfig, resolveReviewConfig } from "../../../kernel/policy.js";
import { resolveQuotaConfig } from "../../../kernel/quota.js";
import { DEFAULT_MAX_TOKENS_PER_STAGE, resolveRubricsConfig } from "../../../kernel/rubrics.js";
import { isPlainObject } from "../../../kernel/utils.js";
import { DEFAULT_LOCALE, type SupportedLocale } from "../i18n/index.js";
import { formatPolicyRule } from "../policy-format.js";
import type { PolicyFieldSource, PolicySummaryView } from "../views/policy.js";

/** Turns a policy into what the panel shows. */
type Fields = Readonly<Record<string, unknown>>;
export type PolicySource = "repo" | "global" | "default";
export interface PolicyOrigin {
  readonly layers?: { readonly global?: string | null; readonly repo?: string | null } | undefined; readonly fieldSources?: Readonly<Record<string, PolicyFieldSource>> | undefined;
  readonly hashes?: { readonly global: string | null; readonly repo: string | null } | undefined; readonly locale?: SupportedLocale | undefined;
}

export function policyObjectToSummaryView(policy: OwlGatePolicy, source: PolicySource, path: string, locale: SupportedLocale = DEFAULT_LOCALE): PolicySummaryView {
  const { enabled, quiet_window, script, default_lease_ttl, max_decisions_per_lease, allowed_paths } = resolveDelegationConfig(policy), rubrics = resolveRubricsConfig(policy);
  const candidates = (role: "oracle" | "reviewer", usualEffort: string) => policy.roles[role].map(({ agent, model, effort = usualEffort, enabled: isOn }) => ({ agent, model, effort, ...(isOn !== undefined ? { enabled: isOn } : {}) }));
  return {
    source, path, crossFamily: resolveCrossFamilyConfig(policy), review: { ...resolveReviewConfig(policy) }, quota: { agents: resolveQuotaConfig(policy).agents },
    delegation: { enabled, quiet_window, script, default_lease_ttl, max_decisions_per_lease, allowed_paths }, rubrics: { max_tokens_per_stage: rubrics.maxTokensPerStage, items: rubrics.items },
    oracle: { confirm_plans: resolveOracleConfig(policy).confirm_plans }, oracleCandidates: candidates("oracle", "xhigh"), reviewerCandidates: candidates("reviewer", "high"),
    rules: policy.rules.map((rule, index) => ({ index, when: describeWhen(rule), then: describeThen(rule), ...formatPolicyRule({ ...rule }, locale) })),
  };
}

const fieldsOf = (v: unknown): Fields => (isPlainObject(v) ? v : {});
function describeWhen(rule: object): string {
  if ("default" in rule) return "default";
  const { risk, event, paths, only, lines_changed: lines } = fieldsOf("when" in rule && rule.when);
  return [risk && `risk=${risk}`, event && `event=${event}`, Array.isArray(paths) && `paths=${JSON.stringify(paths)}${only ? " (only)" : ""}`, lines && `lines ${lines}`].filter(Boolean).join(" & ") || "when";
}
function describeThen(rule: object): string {
  const { action, effort, model } = fieldsOf("then" in rule && rule.then);
  return [action ?? "review", effort && `effort=${effort}`, model && `model=${model}`].filter(Boolean).join(" ");
}

export const emptyPolicySummary = (source: "default" | "error", path: string, error?: string): PolicySummaryView => ({
  source, path, ...(error ? { error } : {}), crossFamily: { ...DEFAULT_CROSS_FAMILY_CONFIG }, review: { ...DEFAULT_REVIEW_CONFIG }, quota: { agents: {} },
  rubrics: { max_tokens_per_stage: DEFAULT_MAX_TOKENS_PER_STAGE, items: {} }, oracle: { confirm_plans: false }, oracleCandidates: [], reviewerCandidates: [], rules: [],
});

/** Undefined when nobody knows: an old CLI does not say which layers it read. */
export function policyHasRepoOverride(policy: PolicySummaryView | null | undefined): boolean | undefined {
  if (policy?.layers) return Boolean(policy.layers.repo);
  return policy?.source === "repo" ? true : undefined;
}
/** The file of the repository's own layer. */
export const repoPolicyPathOf = (policy: PolicySummaryView | null | undefined): string | null => policy?.layers?.repo ?? (policy?.source === "repo" ? policy.path : null);

/** Null when the policy does not match the schema. */
export function parsePolicyObject(raw: unknown, source: PolicySource, path: string, { layers, fieldSources, hashes, locale }: PolicyOrigin = {}): PolicySummaryView | null {
  const checked = validateOwlGatePolicy(raw);
  return checked.ok ? { ...policyObjectToSummaryView(checked.value as OwlGatePolicy, source, path, locale), ...compact({ layers, fieldSources: cleanPolicyFieldSources(fieldSources), hashes }) } : null;
}

export function cleanPolicyFieldSources(raw: unknown): Readonly<Record<string, PolicyFieldSource>> | undefined {
  const known = Object.entries(fieldsOf(raw)).filter((entry): entry is [string, PolicyFieldSource] => entry[1] === "default" || entry[1] === "global" || entry[1] === "repo");
  return known.length > 0 ? Object.fromEntries(known) : undefined;
}
