import { DEFAULT_LOCALE, m, type SupportedLocale } from "./i18n/index.js";

export type RuleActionTone = "neutral" | "accent" | "success" | "warning" | "danger";
export interface FormattedPolicyRule { readonly title: string; readonly subtitle?: string; readonly actionLabel: string; readonly actionTone: RuleActionTone }
type Fields = Record<string, unknown>;
type Lo = { readonly locale: SupportedLocale };
type Text = (params: Record<string, never>, lo: Lo) => string;

const DOC_ONLY = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
const ACTIONS = new Map<string, readonly [Text, RuleActionTone]>([["skip", [m.policy_action_skip, "neutral"]], ["human", [m.policy_action_human, "warning"]], ["no_model", [m.policy_action_no_model, "warning"]]]);
const RISKS = new Map<string, Text>([["L2", m.policy_cond_risk_l2], ["L1", m.policy_cond_risk_l1], ["L0", m.policy_cond_risk_l0]]);
const EVENTS = new Map<string, Text>([["review", m.policy_cond_event_review], ["plan", m.policy_cond_event_plan], ["decide", m.policy_cond_event_decide], ["arbitrate", m.policy_cond_event_arbitrate]]);
const OPERATORS = new Map<string, Text>([[">", m.policy_cond_lines_gt], [">=", m.policy_cond_lines_gte], ["<", m.policy_cond_lines_lt], ["<=", m.policy_cond_lines_lte]]);
const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Says in words what a rule of the policy does, and when. */
export function formatPolicyRule(rule: Fields, locale: SupportedLocale = DEFAULT_LOCALE): FormattedPolicyRule {
  const lo = { locale }, then = (rule["then"] as Fields | undefined) ?? {}, when = (rule["when"] as Fields | undefined) ?? {}, model = str(then["model"]), hint = model ? [m.policy_cond_model_hint({ model }, lo)] : [];
  const [actionLabel, actionTone] = describeAction(then, lo), isDefault = "default" in rule, patterns = !isDefault && Array.isArray(when["paths"]) ? when["paths"].map(str).filter(Boolean) : [];
  const title = isDefault ? m.policy_cond_default({}, lo) : describeConditions(when, patterns, lo).join(m.policy_cond_and({}, lo)) || m.policy_cond_custom({}, lo);
  const subtitle = [...(patterns.length > 0 ? [patterns.join(" · ")] : []), ...hint].join(" · ");
  return { title, ...(subtitle ? { subtitle } : {}), actionLabel, actionTone };
}

function describeAction(then: Fields, lo: Lo): readonly [string, RuleActionTone] {
  const known = ACTIONS.get(str(then["action"]).toLowerCase()), effort = str(then["effort"]).toLowerCase();
  if (known) return [known[0]({}, lo), known[1]];
  if (effort === "xhigh" || effort === "high") return [m.policy_action_deep_effort({ effort }, lo), "accent"];
  if (effort === "low") return [m.policy_action_fast_effort({ effort }, lo), "success"];
  return [effort ? m.policy_action_standard_effort({ effort }, lo) : m.policy_action_standard({}, lo), "success"];
}

function describeConditions(when: Fields, patterns: readonly string[], lo: Lo): string[] {
  const risk = str(when["risk"]).toUpperCase(), event = str(when["event"]).toLowerCase(), lines = str(when["lines_changed"]), parts: string[] = [];
  if (risk) parts.push(RISKS.get(risk)?.({}, lo) ?? m.policy_cond_risk_other({ risk }, lo));
  if (event) parts.push(EVENTS.get(event)?.({}, lo) ?? m.policy_cond_event_other({ event }, lo));
  if (patterns.length > 0) parts.push(when["only"] !== true ? m.policy_cond_key_paths({}, lo) : patterns.every((pattern) => DOC_ONLY.test(pattern)) ? m.policy_cond_docs_only({}, lo) : m.policy_cond_paths_only({}, lo));
  if (lines) parts.push(describeLines(lines, lo));
  return parts;
}
function describeLines(expr: string, lo: Lo): string {
  const [, operator = ">", count] = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(expr) ?? [];
  return count ? m.policy_cond_lines_spec({ op: (OPERATORS.get(operator) ?? m.policy_cond_lines_eq)({}, lo), count }, lo) : m.policy_cond_lines_other({ expr }, lo);
}
