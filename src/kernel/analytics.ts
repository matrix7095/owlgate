import {
  validateKetchupBrief,
  type KetchupActionItem,
  type KetchupBrief,
} from "../contracts/index.js";
import type { LedgerEvent } from "./ports.js";

export type FixHierarchyLayer =
  | "architecture"
  | "type"
  | "lint_or_preflight"
  | "test"
  | "skill_doc";

const FIX_RANK: Readonly<Record<FixHierarchyLayer, number>> = {
  architecture: 1,
  type: 2,
  lint_or_preflight: 3,
  test: 4,
  skill_doc: 5,
};

export interface InsightSuggestion {
  readonly category: string;
  readonly occurrences: number;
  readonly recommendedLayer: FixHierarchyLayer;
  readonly recommendation: string;
  readonly sampleEventSeq: number;
  readonly sampleReason: string;
}

function sanitizeNarrative(text: string): string {
  const cleaned = text
    .replace(/\b[0-9a-f]{7,40}\b/gi, "")
    .replace(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+/g, "")
    .replace(/`[^`]*`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const fallback = cleaned.length > 0 ? cleaned : "夜间门禁按策略运行完成。";
  return fallback.length <= 100 ? fallback : `${fallback.slice(0, 99)}…`;
}

export function buildKetchupBrief(input: {
  readonly generatedAt: string;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly stats: KetchupBrief["stats"];
  readonly actionItems: readonly KetchupActionItem[];
  readonly whatHappenedRaw: string;
  readonly crossFamilyReviewerFamily: string | null;
  readonly focusHighlights: readonly string[];
}): KetchupBrief {
  const waitingCount = input.actionItems.length;
  const waitingSummary =
    waitingCount === 0
      ? "没有在等你的事项。"
      : `有 ${waitingCount} 项在等你拍板或处理。`;

  const focusReview: KetchupBrief["focus_review"] = input.crossFamilyReviewerFamily
    ? {
        cross_family_checked: true,
        reviewer_family: input.crossFamilyReviewerFamily,
        note: `重点关注由异构家族模型（${input.crossFamilyReviewerFamily}）复核决策记录生成。`,
        highlights: [...input.focusHighlights],
      }
    : {
        cross_family_checked: false,
        note: "未做交叉复核：缺少与当晚执行者不同家族的模型。",
        highlights: [...input.focusHighlights],
      };

  const brief: KetchupBrief = {
    schema_version: 1,
    generated_at: input.generatedAt,
    window_start: input.windowStart,
    window_end: input.windowEnd,
    waiting_summary: waitingSummary,
    what_happened: sanitizeNarrative(input.whatHappenedRaw),
    stats: { ...input.stats },
    action_items: [...input.actionItems],
    focus_review: focusReview,
  };

  const checked = validateKetchupBrief(brief);
  if (!checked.ok) {
    throw new Error(
      `Generated ketchup brief violated schema: ${checked.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
    );
  }
  return checked.value;
}

export function formatDecisionTrailTsv(events: readonly LedgerEvent[]): string {
  const header = "at\tphase\tdecision\treason\tevidence_ref\tresult\trollback_plan";
  const clean = (s: string): string => s.replace(/[\t\r\n]+/g, " ");
  const rows = events.map((e) =>
    [
      clean(e.at),
      clean(e.phase),
      clean(e.decision),
      clean(e.reason),
      clean(e.evidence_ref),
      clean(e.result),
      clean(e.rollback_plan),
    ].join("\t"),
  );
  return `${[header, ...rows].join("\n")}\n`;
}

function classifyFixLayer(category: string): {
  readonly layer: FixHierarchyLayer;
  readonly recommendation: string;
} {
  const c = category.toLowerCase();
  if (c.includes("layer") || c.includes("arch") || c.includes("boundary") || c.includes("cycle")) {
    return {
      layer: "architecture",
      recommendation: "Enforce module boundary structurally so invalid wiring cannot exist.",
    };
  }
  if (c.includes("type") || c.includes("null") || c.includes("schema") || c.includes("contract")) {
    return {
      layer: "type",
      recommendation: "Tighten JSON Schema or TypeScript types to make invalid states unrepresentable.",
    };
  }
  if (c.includes("lint") || c.includes("format") || c.includes("security") || c.includes("secret")) {
    return {
      layer: "lint_or_preflight",
      recommendation: "Add a preflight command or lint check with actionable fix hint.",
    };
  }
  if (c.includes("bug") || c.includes("regression") || c.includes("race") || c.includes("test")) {
    return {
      layer: "test",
      recommendation: "Add a regression/invariant test using the historical failing sample.",
    };
  }
  return {
    layer: "skill_doc",
    recommendation: "Document the judgment guideline in skills/owlgate/SKILL.md.",
  };
}

export function analyzeInsights(events: readonly LedgerEvent[]): readonly InsightSuggestion[] {
  const buckets = new Map<string, { count: number; sampleSeq: number; sampleReason: string }>();

  for (const ev of events) {
    if (ev.decision !== "REJECTED") continue;
    const rawList = Array.isArray(ev.payload["findingCategories"])
      ? (ev.payload["findingCategories"] as unknown[])
      : null;
    const categories: string[] = [];
    if (rawList && rawList.length > 0) {
      for (const item of rawList) {
        if (typeof item === "string" && item.trim().length > 0) {
          categories.push(item.trim());
        } else if (
          typeof item === "object" &&
          item !== null &&
          typeof (item as Record<string, unknown>)["category"] === "string"
        ) {
          const c = String((item as Record<string, unknown>)["category"]).trim();
          if (c.length > 0) categories.push(c);
        }
      }
    }
    if (categories.length === 0) {
      const fallbackCategory =
        typeof ev.payload["category"] === "string" && ev.payload["category"].length > 0
          ? ev.payload["category"]
          : "uncategorized";
      categories.push(fallbackCategory);
    }
    for (const rawCategory of categories) {
      const cur = buckets.get(rawCategory);
      if (!cur) {
        buckets.set(rawCategory, {
          count: 1,
          sampleSeq: ev.seq,
          sampleReason: ev.reason || "rejected finding",
        });
      } else {
        cur.count += 1;
      }
    }
  }

  const suggestions: InsightSuggestion[] = [];
  for (const [category, stats] of buckets) {
    if (stats.count < 2) continue;
    const fix = classifyFixLayer(category);
    suggestions.push({
      category,
      occurrences: stats.count,
      recommendedLayer: fix.layer,
      recommendation: fix.recommendation,
      sampleEventSeq: stats.sampleSeq,
      sampleReason: stats.sampleReason,
    });
  }

  return suggestions.sort((a, b) => {
    const rankDiff = FIX_RANK[a.recommendedLayer] - FIX_RANK[b.recommendedLayer];
    if (rankDiff !== 0) return rankDiff;
    return b.occurrences - a.occurrences;
  });
}
