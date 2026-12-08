export type RuleActionTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface FormattedPolicyRule {
  readonly title: string;
  readonly subtitle?: string;
  readonly actionLabel: string;
  readonly actionTone: RuleActionTone;
}

const DOC_ONLY_PATTERN_RE = /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;
const EVENT_LABELS: Record<string, string> = {
  review: "代码审查",
  plan: "方案评审",
  decide: "代理决策",
  arbitrate: "争议仲裁",
};
const OP_LABELS: Record<string, string> = { ">": "超过", ">=": "不少于", "<": "少于", "<=": "不超过" };
const RISK_LABELS: Record<string, string> = {
  L2: "高风险改动（L2 红线）",
  L1: "中风险改动（L1）",
  L0: "低风险改动（L0）",
};
const ACTION_FIXED: Record<string, readonly [string, RuleActionTone]> = {
  skip: ["跳过审查", "neutral"],
  human: ["人工确认", "warning"],
  no_model: ["无可用模型", "warning"],
};
const EFFORT_BADGES: Record<string, readonly [string, RuleActionTone]> = {
  xhigh: ["深度审查 · xhigh", "accent"],
  high: ["深度审查 · high", "accent"],
  low: ["快速审查 · low", "success"],
  medium: ["标准审查 · medium", "success"],
};

function formatLinesChangedZh(raw: string): string {
  const m = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(raw.trim());
  if (!m) return `改动行数 ${raw.trim()}`;
  return `单次改动${OP_LABELS[m[1] ?? ">"] ?? "等于"} ${m[2]!} 行`;
}

function formatRuleActionZh(thenRaw: Record<string, unknown>) {
  const action = (typeof thenRaw["action"] === "string" ? thenRaw["action"] : "review").trim().toLowerCase();
  const effort = (typeof thenRaw["effort"] === "string" ? thenRaw["effort"] : "").trim().toLowerCase();
  const model = (typeof thenRaw["model"] === "string" ? thenRaw["model"] : "").trim();
  const modelHint = model ? `指定模型：${model}` : undefined;
  const fixed = ACTION_FIXED[action];
  const [actionLabel, actionTone] = fixed ??
    EFFORT_BADGES[effort] ?? [effort ? `标准审查 · ${effort}` : "标准审查", "success" as const];
  return { actionLabel, actionTone, ...(modelHint ? { modelHint } : {}) };
}

export function formatPolicyRuleZh(rule: Record<string, unknown>): FormattedPolicyRule {
  const { actionLabel, actionTone, modelHint } = formatRuleActionZh(
    (rule["then"] as Record<string, unknown> | undefined) ?? {},
  );
  if ("default" in rule) {
    return { title: "其余代码改动（兜底）", ...(modelHint ? { subtitle: modelHint } : {}), actionLabel, actionTone };
  }
  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  const titleParts: string[] = [];
  const subParts: string[] = [];
  if (typeof w["risk"] === "string" && w["risk"].trim()) {
    const risk = w["risk"].trim().toUpperCase();
    titleParts.push(RISK_LABELS[risk] ?? `风险等级 ${risk}`);
  }
  if (typeof w["event"] === "string" && w["event"].trim()) {
    const ev = w["event"].trim().toLowerCase();
    titleParts.push(EVENT_LABELS[ev] ?? `触发事件：${ev}`);
  }
  if (Array.isArray(w["paths"])) {
    const patterns = w["paths"]
      .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
      .map((p) => p.trim());
    if (patterns.length > 0) {
      titleParts.push(
        w["only"] === true
          ? patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p))
            ? "仅改动文档或变更记录"
            : "仅改动指定路径"
          : "涉及关键路径",
      );
      subParts.push(patterns.join(" · "));
    }
  }
  if (typeof w["lines_changed"] === "string" && w["lines_changed"].trim()) {
    titleParts.push(formatLinesChangedZh(w["lines_changed"]));
  }
  if (modelHint) subParts.push(modelHint);
  const subtitle = subParts.join(" · ");
  return {
    title: titleParts.join("且") || "自定义条件",
    ...(subtitle ? { subtitle } : {}),
    actionLabel,
    actionTone,
  };
}
