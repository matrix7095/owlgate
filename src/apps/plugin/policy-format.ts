import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

export type RuleActionTone = "neutral" | "accent" | "success" | "warning" | "danger";
export interface FormattedPolicyRule { readonly title: string; readonly subtitle?: string; readonly actionLabel: string; readonly actionTone: RuleActionTone }

const DOC_ONLY_PATTERN_RE = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export function formatPolicyRule(rule: Record<string, unknown>, locale: SupportedLocale = DEFAULT_LOCALE): FormattedPolicyRule {
  const o = { locale };
  const thenRaw = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  const action = (str(thenRaw["action"]) || "review").toLowerCase();
  const effort = str(thenRaw["effort"]).toLowerCase();
  const modelHint = str(thenRaw["model"]) ? m.policy_cond_model_hint({ model: str(thenRaw["model"]) }, o) : undefined;
  const actionResolved: readonly [string, RuleActionTone] = action === "skip"
    ? [m.policy_action_skip({}, o), "neutral"]
    : action === "human"
      ? [m.policy_action_human({}, o), "warning"]
      : action === "no_model"
        ? [m.policy_action_no_model({}, o), "warning"]
        : effort === "xhigh" || effort === "high"
          ? [m.policy_action_deep_effort({ effort }, o), "accent"]
          : effort === "low"
            ? [m.policy_action_fast_effort({ effort }, o), "success"]
            : effort
              ? [m.policy_action_standard_effort({ effort }, o), "success"]
              : [m.policy_action_standard({}, o), "success"];
  const [actionLabel, actionTone] = actionResolved;
  if ("default" in rule) return { title: m.policy_cond_default({}, o), ...(modelHint ? { subtitle: modelHint } : {}), actionLabel, actionTone };
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  const titleParts: string[] = [];
  const subParts: string[] = [];
  const [risk, ev, lines] = [str(w["risk"]).toUpperCase(), str(w["event"]).toLowerCase(), str(w["lines_changed"])];
  if (risk) {
    titleParts.push(
      risk === "L2" ? m.policy_cond_risk_l2({}, o)
        : risk === "L1" ? m.policy_cond_risk_l1({}, o)
          : risk === "L0" ? m.policy_cond_risk_l0({}, o)
            : m.policy_cond_risk_other({ risk }, o),
    );
  }
  if (ev) {
    titleParts.push(
      ev === "review" ? m.policy_cond_event_review({}, o)
        : ev === "plan" ? m.policy_cond_event_plan({}, o)
          : ev === "decide" ? m.policy_cond_event_decide({}, o)
            : ev === "arbitrate" ? m.policy_cond_event_arbitrate({}, o)
              : m.policy_cond_event_other({ event: ev }, o),
    );
  }
  if (Array.isArray(w["paths"])) {
    const patterns = w["paths"].map(str).filter(Boolean);
    if (patterns.length > 0) {
      titleParts.push(
        w["only"] === true
          ? (patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p)) ? m.policy_cond_docs_only({}, o) : m.policy_cond_paths_only({}, o))
          : m.policy_cond_key_paths({}, o),
      );
      subParts.push(patterns.join(" · "));
    }
  }
  if (lines) {
    const match = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(lines);
    if (match) {
      const opSym = match[1] ?? ">";
      const op = opSym === ">" ? m.policy_cond_lines_gt({}, o)
        : opSym === ">=" ? m.policy_cond_lines_gte({}, o)
          : opSym === "<" ? m.policy_cond_lines_lt({}, o)
            : opSym === "<=" ? m.policy_cond_lines_lte({}, o)
              : m.policy_cond_lines_eq({}, o);
      titleParts.push(m.policy_cond_lines_spec({ op, count: match[2]! }, o));
    } else {
      titleParts.push(m.policy_cond_lines_other({ expr: lines }, o));
    }
  }
  if (modelHint) subParts.push(modelHint);
  const subtitle = subParts.join(" · ");
  return { title: titleParts.join(m.policy_cond_and({}, o)) || m.policy_cond_custom({}, o), ...(subtitle ? { subtitle } : {}), actionLabel, actionTone };
}

export function formatPolicyRuleZh(rule: Record<string, unknown>): FormattedPolicyRule {
  return formatPolicyRule(rule, "zh-CN");
}
