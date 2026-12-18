import { isPlainObject } from "../../kernel/utils.js";
import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";
import type { GuidanceStatusPayload, PolicyFieldSource, PolicySavePatch, PolicySummaryView, V1PanelSnapshot } from "./v1-panel-service.js";

export const KNOWN_AGENTS = ["claude", "codex", "antigravity", "opencode", "pi"] as const;
export const AGENT_LABELS: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  pi: "Pi",
};

export function normRepoPathKey(p: string): string {
  const t = p.replace(/[\\/]+$/, "");
  return /^[A-Za-z]:[\\/]/.test(t) || t.startsWith("\\\\") || t.startsWith("//")
    ? t.replace(/\//g, "\\").toLowerCase()
    : t;
}

export const isValidPolicySummary = (v: unknown): v is PolicySummaryView =>
  isPlainObject(v) && typeof v["source"] === "string" && isPlainObject(v["crossFamily"])
  && typeof v["crossFamily"]["reviewer"] === "string" && typeof v["crossFamily"]["oracle"] === "string"
  && Array.isArray(v["oracleCandidates"]) && Array.isArray(v["reviewerCandidates"]);

export const isValidPanelSnap = (s: Partial<V1PanelSnapshot> | null | undefined): s is V1PanelSnapshot =>
  Boolean(s && isValidPolicySummary(s.policy) && (s.globalPolicy === undefined || isValidPolicySummary(s.globalPolicy)));

export const isValidCachedSnap = (s: Partial<V1PanelSnapshot> | null | undefined): s is V1PanelSnapshot =>
  Boolean(
    isValidPanelSnap(s) && typeof s.hostId === "string" && typeof s.refreshedAt === "string"
    && [s.pipelines, s.hosts, s.repos].every(Array.isArray),
  );

/** CLIs before 4.10 report no skill state and install only the reminder hooks. */
export const isHooksOnlyCli = (status: GuidanceStatusPayload | undefined): boolean =>
  Boolean(status?.agents.some((a) => a.supported)) && !status?.agents.some((a) => a.skill);

export function flipGuidanceStatusEnabled(
  prev: GuidanceStatusPayload,
  enabled: boolean,
  locale: SupportedLocale = DEFAULT_LOCALE,
): GuidanceStatusPayload {
  const o = { locale };
  return {
    enabled,
    agents: prev.agents.map((a) =>
      a.state === "active" && !enabled
        ? { ...a, state: "paused_by_switch", reason: m.guidance_reason_paused({}, o), reasonCode: "paused_by_switch", actionHint: m.guidance_action_hint_paused({}, o), actionHintCode: "paused_by_switch" }
        : a.state === "paused_by_switch" && enabled
          ? { ...a, state: "active", reason: m.guidance_reason_active({}, o), reasonCode: "active", actionHint: null, actionHintCode: null }
          : a,
    ),
  };
}

export function cleanPolicyFieldSources(
  fieldSources: unknown,
): Readonly<Record<string, PolicyFieldSource>> | undefined {
  if (!isPlainObject(fieldSources)) return undefined;
  const entries = Object.entries(fieldSources).filter(
    ([, v]) => v === "default" || v === "global" || v === "repo",
  );
  return entries.length > 0 ? (Object.fromEntries(entries) as Record<string, PolicyFieldSource>) : undefined;
}

export function patchedPolicyKeys(patch: PolicySavePatch): string[] {
  return [
    ...(patch.cross_family?.reviewer !== undefined ? ["cross_family.reviewer"] : []),
    ...(patch.cross_family?.oracle !== undefined ? ["cross_family.oracle"] : []),
    ...(patch.roles?.reviewer !== undefined ? ["roles.reviewer"] : []),
    ...(patch.roles?.oracle !== undefined ? ["roles.oracle"] : []),
    ...Object.keys(patch.review ?? {}).map((k) => `review.${k}`),
    ...Object.keys(patch.quota?.agents ?? {}).map((ag) => `quota.agents.${ag}`),
    ...Object.keys(patch.delegation ?? {}).map((k) => `delegation.${k}`),
    ...(patch.rubrics?.max_tokens_per_stage !== undefined ? ["rubrics.max_tokens_per_stage"] : []),
    ...Object.keys(patch.rubrics?.items ?? {}).map((id) => `rubrics.items.${id}`),
    ...Object.keys(patch.oracle ?? {}).map((k) => `oracle.${k}`),
  ];
}

function omitSubKeys(src: Record<string, unknown> | undefined, sup: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!src) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) if (v !== undefined && sup?.[k] === undefined) out[k] = v;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function subtractPolicySavePatch(failed: PolicySavePatch, supersededBy: PolicySavePatch): PolicySavePatch {
  const out: Record<string, unknown> = {};
  for (const key of ["cross_family", "roles", "review", "delegation", "oracle"] as const) {
    const rem = omitSubKeys(failed[key] as Record<string, unknown> | undefined, supersededBy[key] as Record<string, unknown> | undefined);
    if (rem) out[key] = rem;
  }
  const remQuota = omitSubKeys(failed.quota?.agents as Record<string, unknown> | undefined, supersededBy.quota?.agents as Record<string, unknown> | undefined);
  if (remQuota) out["quota"] = { agents: remQuota };
  if (failed.rubrics) {
    const remMax = failed.rubrics.max_tokens_per_stage !== undefined && supersededBy.rubrics?.max_tokens_per_stage === undefined
      ? failed.rubrics.max_tokens_per_stage
      : undefined;
    const remItems = omitSubKeys(failed.rubrics.items as Record<string, unknown> | undefined, supersededBy.rubrics?.items as Record<string, unknown> | undefined);
    if (remMax !== undefined || remItems) {
      out["rubrics"] = { ...(remMax !== undefined ? { max_tokens_per_stage: remMax } : {}), ...(remItems ? { items: remItems } : {}) };
    }
  }
  return out as PolicySavePatch;
}

export function mergePolicySavePatch(base: PolicySavePatch, next: PolicySavePatch): PolicySavePatch {
  const mergedQuotaAgents = base.quota?.agents || next.quota?.agents
    ? { ...(base.quota?.agents ?? {}), ...(next.quota?.agents ?? {}) }
    : undefined;
  const mergedDelegation = base.delegation || next.delegation
    ? { ...(base.delegation ?? {}), ...(next.delegation ?? {}) }
    : undefined;
  const mergedRubrics = base.rubrics || next.rubrics
    ? {
        ...(base.rubrics ?? {}),
        ...(next.rubrics ?? {}),
        ...(base.rubrics?.items || next.rubrics?.items ? { items: { ...(base.rubrics?.items ?? {}), ...(next.rubrics?.items ?? {}) } } : {}),
      }
    : undefined;
  return {
    ...base,
    ...(next.review ? { review: { ...(base.review ?? {}), ...next.review } } : {}),
    ...(next.cross_family ? { cross_family: { ...(base.cross_family ?? {}), ...next.cross_family } } : {}),
    ...(next.roles ? { roles: { ...(base.roles ?? {}), ...next.roles } } : {}),
    ...(next.oracle ? { oracle: { ...(base.oracle ?? {}), ...next.oracle } } : {}),
    ...(mergedQuotaAgents ? { quota: { agents: mergedQuotaAgents } } : {}),
    ...(mergedDelegation ? { delegation: mergedDelegation } : {}),
    ...(mergedRubrics ? { rubrics: mergedRubrics } : {}),
  } as PolicySavePatch;
}
