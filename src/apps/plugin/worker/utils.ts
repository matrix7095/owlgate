import { realpathSync } from "node:fs";
import { defaultV1DbPath, SqliteV1Store } from "../../../adapters/sqlite/store.js";
import type { CodexTrustReceipt } from "../../../kernel/guidance.js";
import { isPlainObject as isObj } from "../../../kernel/utils.js";
import { hostKeyLabel } from "../host-key.js";
import { m, type SupportedLocale } from "../i18n/index.js";
import { compareSemver, normRepoPathKey, PLUGIN_VERSION, type ModelOptionView, type OrcaCliHostEntry } from "../orca-env.js";
import { CATALOG_CLI_MISSING_RE as CLI_MISSING_WARN_RE } from "../../../kernel/model-catalog.js";
import type { PolicyScope } from "../policy-scope-store.js";
import { isValidPolicySummary } from "../policy-utils.js";
import type {
  HostOptionView, PolicyAgentQuotaRuleView, PolicyFieldSource, PolicyRubricItemView, PolicySummaryView,
} from "../v1-panel-service.js";
import { GLOBAL_SCOPE_KEY, REVIEW_FIELDS, type ModelsFetchRes } from "./types.js";

export const eachObj = (v: unknown, fn: (k: string, val: Record<string, unknown>) => void): void => {
  if (isObj(v)) for (const [k, x] of Object.entries(v)) if (isObj(x)) fn(k, x);
};
export const errText = (err: unknown, fallback?: string): string => (err instanceof Error ? err.message : (fallback ?? String(err)));
export const nonEmptyStr = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v : null);
export const canonicalLocalPath = (p: string | null | undefined): string | null => { try { return p ? realpathSync.native(p) : null; } catch { return p ?? null; } };
export const unrefTimer = (t: ReturnType<typeof setTimeout>): void => { t.unref?.(); };
export const withLocalStore = <T>(v1DbPath: string | undefined, fn: (store: SqliteV1Store) => T): T => {
  const store = new SqliteV1Store(v1DbPath ?? defaultV1DbPath());
  try { return fn(store); } finally { store.close(); }
};
export const isCliOutdated = (cliVersion: string | null | undefined, cliMissing?: boolean): boolean =>
  Boolean(!cliMissing && cliVersion && compareSemver(PLUGIN_VERSION, cliVersion) > 0);
export const scopedPolicyKey = (hostId: string, scope: PolicyScope, repoRoot: string | null): string | null =>
  scope === "global" ? `${hostId}\0${GLOBAL_SCOPE_KEY}` : repoRoot ? `${hostId}\0${repoRoot}` : null;
export const policyTestCacheKey = (hostId: string, repoRoot: string): string =>
  `${hostId}\0${normRepoPathKey(repoRoot) || repoRoot}`;

export function mergeModelCatalogWithCache(
  prevModels: readonly ModelOptionView[],
  nextRes: ModelsFetchRes,
): ModelsFetchRes {
  if (prevModels.length === 0) return nextRes;
  const rawWarnings = nextRes.warnings?.length
    ? nextRes.warnings
    : nextRes.error
      ? nextRes.error.split(";")
      : [];
  if (rawWarnings.length === 0) return nextRes;
  let orcaWarned = false;
  const missingCliAgents = new Set<string>();
  const retryableWarnedAgents = new Set<string>();
  for (const raw of rawWarnings) {
    const match = /^([a-z0-9_-]+)\s*[:：]\s*(.+)$/i.exec(raw.trim());
    if (!match) continue;
    const prefix = match[1]!.toLowerCase();
    const detail = match[2]!.trim();
    if (prefix === "orca") {
      orcaWarned = true;
    } else if (CLI_MISSING_WARN_RE.test(detail)) {
      missingCliAgents.add(prefix);
    } else {
      retryableWarnedAgents.add(prefix);
    }
  }
  if (!orcaWarned && retryableWarnedAgents.size === 0) return nextRes;
  const freshAgents = new Set(nextRes.models.map((m) => m.agent.trim().toLowerCase()).filter(Boolean));
  const carried = prevModels.filter((m) => {
    const agent = m.agent.trim().toLowerCase();
    return Boolean(agent) && !freshAgents.has(agent) && !missingCliAgents.has(agent) && (orcaWarned || retryableWarnedAgents.has(agent));
  });
  if (carried.length === 0) return nextRes;
  return { ...nextRes, models: [...nextRes.models, ...carried] };
}

export function formatLocalizedCodexTrustReceipt(r: CodexTrustReceipt, locale: SupportedLocale): string[] {
  const o = { locale };
  const lines: string[] = [];
  const allDisabled = r.disabled.length > 0 && r.confirmed.length === 0 && r.unresolved.length === 0 && r.persistedOnly.length === 0;
  if (r.state === "granted") {
    const path = r.configPath ? (locale === "zh-CN" ? `：${r.configPath}` : `: ${r.configPath}`) : "";
    lines.push(m.worker_codex_trust_granted({ path }, o));
  } else if (r.state === "unchanged" && !allDisabled) {
    lines.push(m.worker_codex_trust_unchanged({}, o));
  } else if (r.state === "skipped") {
    lines.push(m.worker_codex_trust_skipped({ reason: r.reason ?? m.worker_codex_trust_unknown_reason({}, o) }, o));
  } else if (r.state === "unconfirmed") {
    lines.push(
      m.worker_codex_trust_unconfirmed({ reason: r.reason ?? m.worker_codex_trust_recheck_failed({}, o) }, o),
      ...r.persistedOnly.map((key) => m.worker_codex_trust_persisted_only({ key }, o)),
      ...r.unresolved.map((key) => m.worker_codex_trust_unresolved({ key }, o)),
    );
  }
  for (const key of r.disabled) lines.push(m.worker_codex_trust_disabled({ key }, o));
  return lines;
}

export function formatLocalizedGuidanceActionMessage(
  label: string,
  receipt: CodexTrustReceipt | null,
  warnings: readonly string[],
  locale: SupportedLocale,
): string {
  const sep = locale === "zh-CN" ? "；" : "; ";
  const detail = receipt ? formatLocalizedCodexTrustReceipt(receipt, locale).join(sep) : (warnings[0] ?? "");
  if (!detail) return label;
  return locale === "zh-CN" ? `${label}（${detail}）` : `${label} (${detail})`;
}

export function buildHostOptions(entries: readonly OrcaCliHostEntry[], activeHostId: string, locale: SupportedLocale = "en"): HostOptionView[] {
  const out: HostOptionView[] = [], seen = new Set<string>();
  const add = (hostId: string, label: string, kind: "local" | "environment", platform?: string) => {
    if (!seen.has(hostId)) { seen.add(hostId); out.push({ hostId, label, kind, reachable: true, stale: false, ...(platform ? { platform } : {}) }); }
  };
  const local = entries.find((e) => e.hostId === "local");
  add("local", local?.label ?? m.common_local({}, { locale }), "local", local?.platform ?? process.platform);
  for (const e of entries) if (e.hostId !== "local") add(e.hostId, e.label, "environment", e.platform);
  if (activeHostId !== "local") add(activeHostId, hostKeyLabel(activeHostId, locale), "environment");
  return out;
}

export function canonicalizeWorkspaceHost(rawHostId: string | null | undefined, entries: readonly OrcaCliHostEntry[]): string | null {
  const raw = (rawHostId ?? "").trim();
  if (!raw || raw === "local") return "local";
  if (raw.startsWith("env:")) {
    const name = raw.slice(4).toLowerCase();
    return entries.find((e) => e.hostId === raw)?.hostId
      ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === name)?.hostId ?? raw;
  }
  if (raw.startsWith("ssh:")) {
    const sshName = raw.slice(4).toLowerCase();
    return entries.find((e) => e.kind === "environment" && !e.runtimeId && !e.envId && e.envName?.toLowerCase() === sshName)?.hostId ?? null;
  }
  const idToken = raw.startsWith("runtime:") ? raw.slice(8) : raw;
  return entries.find((e) => e.kind === "environment" && (e.runtimeId === idToken || e.envId === idToken))?.hostId
    ?? entries.find((e) => e.kind === "environment" && e.envName?.toLowerCase() === idToken.toLowerCase())?.hostId ?? null;
}

export function mergeGlobalIntoRepoPolicy(repoPol: PolicySummaryView, globalPol: PolicySummaryView): PolicySummaryView | null {
  const prev = repoPol.fieldSources;
  if (!prev || !isValidPolicySummary(repoPol) || !isValidPolicySummary(globalPol)) return null;
  const pick = <T>(k: string, rv: T, gv: T): T => (prev[k] === "repo" ? rv : gv);
  const hasGlobal = Boolean(globalPol.hashes?.global);
  const fieldSources: Record<string, PolicyFieldSource> = { ...(globalPol.fieldSources ?? {}) };
  for (const [k, src] of Object.entries(prev)) {
    fieldSources[k] = src === "repo" ? "repo" : (globalPol.fieldSources?.[k] ?? (hasGlobal ? "global" : "default"));
  }
  const quotaAgents: Record<string, PolicyAgentQuotaRuleView> = {};
  for (const ag of new Set([...Object.keys(globalPol.quota?.agents ?? {}), ...Object.keys(repoPol.quota?.agents ?? {})])) {
    const chosen = pick(`quota.agents.${ag}`, repoPol.quota?.agents?.[ag], globalPol.quota?.agents?.[ag]);
    if (chosen) quotaAgents[ag] = chosen;
  }
  const mergedDelegation = repoPol.delegation || globalPol.delegation
    ? {
        enabled: pick("delegation.enabled", repoPol.delegation?.enabled, globalPol.delegation?.enabled) ?? true,
        quiet_window: pick("delegation.quiet_window", repoPol.delegation?.quiet_window, globalPol.delegation?.quiet_window) ?? null,
        script: pick("delegation.script", repoPol.delegation?.script, globalPol.delegation?.script) ?? null,
        default_lease_ttl: pick("delegation.default_lease_ttl", repoPol.delegation?.default_lease_ttl, globalPol.delegation?.default_lease_ttl) ?? "8h",
        max_decisions_per_lease: pick("delegation.max_decisions_per_lease", repoPol.delegation?.max_decisions_per_lease, globalPol.delegation?.max_decisions_per_lease) ?? 5,
        allowed_paths: pick("delegation.allowed_paths", repoPol.delegation?.allowed_paths, globalPol.delegation?.allowed_paths) ?? null,
      }
    : undefined;
  const mergedRubrics = repoPol.rubrics || globalPol.rubrics
    ? (() => {
        const items: Record<string, PolicyRubricItemView> = {};
        for (const id of new Set([...Object.keys(globalPol.rubrics?.items ?? {}), ...Object.keys(repoPol.rubrics?.items ?? {})])) {
          const chosen = pick(`rubrics.items.${id}`, repoPol.rubrics?.items?.[id], globalPol.rubrics?.items?.[id]);
          if (chosen) items[id] = chosen;
        }
        return {
          max_tokens_per_stage: pick("rubrics.max_tokens_per_stage", repoPol.rubrics?.max_tokens_per_stage, globalPol.rubrics?.max_tokens_per_stage) ?? 800,
          items,
        };
      })()
    : undefined;
  return {
    ...repoPol,
    layers: { global: globalPol.layers?.global ?? null, repo: repoPol.layers?.repo ?? repoPol.path },
    fieldSources,
    hashes: { global: globalPol.hashes?.global ?? null, repo: repoPol.hashes?.repo ?? null },
    crossFamily: {
      reviewer: pick("cross_family.reviewer", repoPol.crossFamily.reviewer, globalPol.crossFamily.reviewer),
      oracle: pick("cross_family.oracle", repoPol.crossFamily.oracle, globalPol.crossFamily.oracle),
    },
    review: Object.fromEntries(REVIEW_FIELDS.map((k) => [k, pick(`review.${k}`, repoPol.review[k], globalPol.review[k])])) as unknown as PolicySummaryView["review"],
    quota: { agents: quotaAgents },
    ...(mergedDelegation ? { delegation: mergedDelegation } : {}),
    ...(mergedRubrics ? { rubrics: mergedRubrics } : {}),
    oracle: { confirm_plans: pick("oracle.confirm_plans", repoPol.oracle?.confirm_plans, globalPol.oracle?.confirm_plans) ?? false },
    oracleCandidates: pick("roles.oracle", repoPol.oracleCandidates, globalPol.oracleCandidates),
    reviewerCandidates: pick("roles.reviewer", repoPol.reviewerCandidates, globalPol.reviewerCandidates),
    rules: pick("rules", repoPol.rules, globalPol.rules),
  };
}
