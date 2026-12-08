export type RuleActionTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface FormattedPolicyRule {
  readonly title: string;
  readonly subtitle?: string;
  readonly actionLabel: string;
  readonly actionTone: RuleActionTone;
}

const DOC_ONLY_PATTERN_RE =
  /^(?:docs\/|\*\*\/\*\.md$|\*\.md$|\.changeset\/|readme|changelog|license)/i;

const EVENT_LABELS: Record<string, string> = {
  review: "代码审查",
  plan: "方案评审",
  decide: "代理决策",
  arbitrate: "争议仲裁",
};

const EFFORT_ZH: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "超高",
};

function formatLinesChangedZh(raw: string): string {
  const m = /^(>=|<=|>|<|==|=)?\s*(\d+)$/.exec(raw.trim());
  if (!m) return `改动行数 ${raw.trim()}`;
  const op = m[1] ?? ">";
  const count = m[2]!;
  if (op === ">") return `单次改动超过 ${count} 行`;
  if (op === ">=") return `单次改动不少于 ${count} 行`;
  if (op === "<") return `单次改动少于 ${count} 行`;
  if (op === "<=") return `单次改动不超过 ${count} 行`;
  return `单次改动等于 ${count} 行`;
}

function isDocOnlyPatterns(patterns: readonly string[]): boolean {
  return (
    patterns.length > 0 &&
    patterns.every((p) => DOC_ONLY_PATTERN_RE.test(p.trim()))
  );
}

export function formatRuleActionZh(thenObj: {
  readonly action?: string;
  readonly effort?: string;
  readonly model?: string;
}): {
  readonly actionLabel: string;
  readonly actionTone: RuleActionTone;
  readonly modelHint?: string;
} {
  const action = (thenObj.action ?? "review").trim().toLowerCase();
  const effort = (thenObj.effort ?? "").trim().toLowerCase();
  const model = (thenObj.model ?? "").trim();
  const modelHint = model ? `指定模型：${model}` : undefined;

  if (action === "skip") {
    return { actionLabel: "跳过审查", actionTone: "neutral", ...(modelHint ? { modelHint } : {}) };
  }
  if (action === "human") {
    return { actionLabel: "人工确认", actionTone: "warning", ...(modelHint ? { modelHint } : {}) };
  }
  if (action === "no_model") {
    return { actionLabel: "无可用模型", actionTone: "warning", ...(modelHint ? { modelHint } : {}) };
  }

  let actionLabel = "标准审查";
  let actionTone: RuleActionTone = "success";
  if (effort === "xhigh") {
    actionLabel = "深度审查 · 超高";
    actionTone = "accent";
  } else if (effort === "high") {
    actionLabel = "深度审查 · 高";
    actionTone = "accent";
  } else if (effort === "low") {
    actionLabel = "快速审查 · 低";
    actionTone = "success";
  } else if (effort === "medium") {
    actionLabel = "标准审查 · 中";
    actionTone = "success";
  } else if (effort && EFFORT_ZH[effort]) {
    actionLabel = `标准审查 · ${EFFORT_ZH[effort]}`;
  }
  return { actionLabel, actionTone, ...(modelHint ? { modelHint } : {}) };
}

export function formatPolicyRuleZh(rule: Record<string, unknown>): FormattedPolicyRule {
  const thenRaw = (rule["then"] as Record<string, unknown> | undefined) ?? {};
  const actionInfo = formatRuleActionZh({
    ...(typeof thenRaw["action"] === "string" ? { action: thenRaw["action"] } : {}),
    ...(typeof thenRaw["effort"] === "string" ? { effort: thenRaw["effort"] } : {}),
    ...(typeof thenRaw["model"] === "string" ? { model: thenRaw["model"] } : {}),
  });

  if ("default" in rule) {
    return {
      title: "其余代码改动（兜底）",
      ...(actionInfo.modelHint ? { subtitle: actionInfo.modelHint } : {}),
      actionLabel: actionInfo.actionLabel,
      actionTone: actionInfo.actionTone,
    };
  }

  const w = (rule["when"] as Record<string, unknown> | undefined) ?? {};
  const titleParts: string[] = [];
  const subParts: string[] = [];

  if (typeof w["risk"] === "string" && w["risk"].trim()) {
    const risk = w["risk"].trim().toUpperCase();
    if (risk === "L2") titleParts.push("高风险改动（L2 红线）");
    else if (risk === "L1") titleParts.push("中风险改动（L1）");
    else if (risk === "L0") titleParts.push("低风险改动（L0）");
    else titleParts.push(`风险等级 ${risk}`);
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
      const only = w["only"] === true;
      if (only) {
        titleParts.push(
          isDocOnlyPatterns(patterns) ? "仅改动文档或变更记录" : "仅改动指定路径",
        );
      } else {
        titleParts.push("涉及关键路径");
      }
      subParts.push(patterns.join(" · "));
    }
  }

  if (typeof w["lines_changed"] === "string" && w["lines_changed"].trim()) {
    titleParts.push(formatLinesChangedZh(w["lines_changed"]));
  }

  if (actionInfo.modelHint) {
    subParts.push(actionInfo.modelHint);
  }

  const title = titleParts.join("且") || "自定义条件";
  const subtitle = subParts.join(" · ");
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    actionLabel: actionInfo.actionLabel,
    actionTone: actionInfo.actionTone,
  };
}
