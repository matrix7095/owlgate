export type RuleActionTone = "neutral" | "accent" | "success" | "warning" | "danger";
export interface FormattedPolicyRule { readonly title: string; readonly subtitle?: string; readonly actionLabel: string; readonly actionTone: RuleActionTone }

const DOC_ONLY_PATTERN_RE = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
const EVENT_LABELS: Record<string, string> = { review: "代码审查", plan: "方案评审", decide: "代理决策", arbitrate: "争议仲裁" };
const OP_LABELS: Record<string, string> = { ">": "超过", ">=": "不少于", "<": "少于", "<=": "不超过" };
const RISK_LABELS: Record<string, string> = { L2: "高风险改动（L2 红线）", L1: "中风险改动（L1）", L0: "低风险改动（L0）" };
const ACTION_FIXED: Record<string, readonly [string, RuleActionTone]> = { skip: ["跳过审查", "neutral"], human: ["人工确认", "warning"], no_model: ["无可用模型", "warning"] };
const EFFORT_BADGES: Record<string, readonly [string, RuleActionTone]> = {
  xhigh: ["深度审查 · xhigh", "accent"], high: ["深度审查 · high", "accent"],
  low: ["快速审查 · low", "success"], medium: ["标准审查 · medium", "success"],
};
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export function formatPolicyRuleZh(rule: Record<string, unknown>): FormattedPolicyRule {
  const thenRaw = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  const action = (str(thenRaw["action"]) || "review").toLowerCase();
  const effort = str(thenRaw["effort"]).toLowerCase();
  const modelHint = str(thenRaw["model"]) ? `指定模型：${str(thenRaw["model"])}` : undefined;
  const [actionLabel, actionTone] = ACTION_FIXED[action] ?? EFFORT_BADGES[effort] ?? [effort ? `标准审查 · ${effort}` : "标准审查", "success" as const];
  if ("default" in rule) return { title: "其余代码改动（兜底）", ...(modelHint ? { subtitle: modelHint } : {}), actionLabel, actionTone };
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  const titleParts: string[] = [];
  const subParts: string[] = [];
  const [risk, ev, lines] = [str(w["risk"]).toUpperCase(), str(w["event"]).toLowerCase(), str(w["lines_changed"])];
  if (risk) titleParts.push(RISK_LABELS[risk] ?? `风险等级 ${risk}`);
  if (ev) titleParts.push(EVENT_LABELS[ev] ?? `触发事件：${ev}`);
  if (Array.isArray(w["paths"])) {
    const patterns = w["paths"].map(str).filter(Boolean);
    if (patterns.length > 0) {
      titleParts.push(w["only"] === true ? (patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p)) ? "仅改动文档或变更记录" : "仅改动指定路径") : "涉及关键路径");
      subParts.push(patterns.join(" · "));
    }
  }
  if (lines) {
    const m = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(lines);
    titleParts.push(m ? `单次改动${OP_LABELS[m[1] ?? ">"] ?? "等于"} ${m[2]!} 行` : `改动行数 ${lines}`);
  }
  if (modelHint) subParts.push(modelHint);
  const subtitle = subParts.join(" · ");
  return { title: titleParts.join("且") || "自定义条件", ...(subtitle ? { subtitle } : {}), actionLabel, actionTone };
}
