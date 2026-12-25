import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadBuiltinRubrics, loadDirectoryRubrics, loadRubricCatalog } from "../../src/adapters/fs/rubrics.js";
import baseline from "./baseline.json" with { type: "json" };
import { scanUnifiedDiffNewComments } from "../../src/kernel/comment-scan.js";
import { evaluateRubricPrechecks } from "../../src/kernel/rubric-precheck.js";
import { resolveEffectiveRubrics } from "../../src/kernel/rubrics.js";

const glob = new PicomatchGlobMatcher();

it("selects the optional examples only for their paired review tasks", () => {
  const { docs, warnings } = loadDirectoryRubrics("skills/owlgate/examples/rubrics", "repo");
  expect(warnings).toEqual([]);
  const selected = (changedPaths: string[], round = 1) => resolveEffectiveRubrics({
    policy: undefined, catalog: docs, role: "reviewer", stage: "review", changedPaths, round,
  }, glob).active.map(({ doc, enforcement }) => [doc.id, enforcement]);
  const paths = ["src/api/profile.ts", "web/editor/save.ts"];
  for (const path of paths) {
    const tasks = baseline.tasks.filter((task) => task.targetFile === path);
    expect(tasks.map((task) => task.hasSeededBug).sort()).toEqual([false, true]);
  }
  const api = ["repo/api-compatibility", "advisory"], editor = ["repo/editor-save", "advisory"];
  expect(selected([paths[0]!])).toEqual([api]);
  expect(selected([paths[1]!])).toEqual([editor]);
  expect(selected(paths)).toEqual([api, editor]);
  expect(selected(["core/main.ts"])).toEqual([]);
  expect(selected(paths, 2)).toEqual([]);
});

const SEEDED_DIFF_CASES: readonly { readonly id: string; readonly expectedHit: boolean; readonly diff: string }[] = [
  { id: "pos-ts-redundant", expectedHit: true, diff: "diff --git a/src/a.ts b/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n+// increment counter by one\n+count += 1;\n" },
  { id: "pos-ts-excuse", expectedHit: true, diff: "diff --git a/src/b.ts b/src/b.ts\n+++ b/src/b.ts\n@@ -1,1 +1,2 @@\n+// shortcut: linear scan until 10k users\n+items.find(Boolean);\n" },
  { id: "pos-py-todo", expectedHit: true, diff: "diff --git a/a.py b/a.py\n+++ b/a.py\n@@ -1,1 +1,2 @@\n+# TODO: remove temporary workaround\n+x = 1\n" },
  { id: "pos-sh-obsolete", expectedHit: true, diff: "diff --git a/run.sh b/run.sh\n+++ b/run.sh\n@@ -1,1 +1,2 @@\n+# Old v0.1 fallback\n+echo ok\n" },
  { id: "pos-css-block", expectedHit: true, diff: "diff --git a/app.css b/app.css\n+++ b/app.css\n@@ -1,1 +1,2 @@\n+/* hack for old safari */\n+.box { display: flex; }\n" },
  { id: "pos-ts-inline-trailing", expectedHit: true, diff: "diff --git a/src/c.ts b/src/c.ts\n+++ b/src/c.ts\n@@ -1,1 +1,2 @@\n+const n = 42; // magic number\n" },
  { id: "neg-clean-ts", expectedHit: false, diff: "diff --git a/src/clean.ts b/src/clean.ts\n+++ b/src/clean.ts\n@@ -1,1 +1,2 @@\n+export const sum = (a: number, b: number) => a + b;\n" },
  { id: "neg-eslint-directive", expectedHit: false, diff: "diff --git a/src/lint.ts b/src/lint.ts\n+++ b/src/lint.ts\n@@ -1,1 +1,2 @@\n+// eslint-disable-next-line @typescript-eslint/no-explicit-any\n+const x: any = 1;\n" },
  { id: "neg-py-docstring-shebang", expectedHit: false, diff: 'diff --git a/tool.py b/tool.py\n+++ b/tool.py\n@@ -0,0 +1,3 @@\n+#!/usr/bin/env python3\n+"""Helpful module docstring."""\n+val = 1  # type: ignore\n' },
  { id: "neg-url-in-string", expectedHit: false, diff: 'diff --git a/src/url.ts b/src/url.ts\n+++ b/src/url.ts\n@@ -1,1 +1,2 @@\n+const endpoint = "https://api.example.com//v1";\n' },
  { id: "neg-context-only-comment", expectedHit: false, diff: "diff --git a/src/ctx.ts b/src/ctx.ts\n+++ b/src/ctx.ts\n@@ -1,3 +1,4 @@\n // existing untouched comment\n const a = 1;\n+const b = 2;\n" },
  { id: "neg-markdown-file", expectedHit: false, diff: "diff --git a/docs/guide.md b/docs/guide.md\n+++ b/docs/guide.md\n@@ -0,0 +1,2 @@\n+# Heading\n+Body\n" },
];

describe("Rubrics seeded smoke eval suite (12 cases: 6 positive, 6 negative)", () => {
  it("achieves 100% precision and recall on the 12-case deterministic comment precheck smoke suite", () => {
    expect(SEEDED_DIFF_CASES).toHaveLength(12);
    for (const tc of SEEDED_DIFF_CASES) {
      const scan = scanUnifiedDiffNewComments(tc.diff);
      expect(scan.totalHits > 0, `Case ${tc.id} expectedHit=${tc.expectedHit}`).toBe(tc.expectedHit);
    }
  });

  it("loads the built-in rubrics + dogfooding repo/adr-discipline within token budget without leaking skill trigger names", () => {
    const builtin = loadBuiltinRubrics();
    expect(builtin.warnings).toEqual([]);
    expect(builtin.docs.map((d) => d.id).sort()).toEqual([
      "owlgate/oracle-decide-premortem",
      "owlgate/oracle-plan-sharpen",
      "owlgate/responsibility-ledger",
      "owlgate/reviewer-behavior",
      "owlgate/reviewer-lean-diff",
      "owlgate/reviewer-new-comments",
    ]);

    const revisedStageSpecs = [
      { id: "owlgate/reviewer-lean-diff", role: "reviewer" as const, stage: "review" as const, changedPaths: ["src/app.ts"] },
      { id: "owlgate/oracle-plan-sharpen", role: "oracle" as const, stage: "plan" as const },
      { id: "owlgate/oracle-decide-premortem", role: "oracle" as const, stage: "decide" as const },
    ];
    for (const spec of revisedStageSpecs) {
      const doc = builtin.docs.find((d) => d.id === spec.id);
      expect(doc, `missing ${spec.id}`).toBeDefined();
      expect(doc!.estimatedTokens, `${spec.id} exceeded 160 tokens (${doc!.estimatedTokens})`).toBeLessThanOrEqual(160);
      const solo = resolveEffectiveRubrics({
        policy: { rubrics: { max_tokens_per_stage: 160 } },
        catalog: [doc!],
        role: spec.role,
        stage: spec.stage,
        ...(spec.changedPaths ? { changedPaths: spec.changedPaths } : {}),
        round: 1,
      }, glob);
      expect(solo.overBudget, `${spec.id} did not fit in 160-token budget`).toBe(false);
      expect(solo.active.map((a) => a.doc.id)).toEqual([spec.id]);
    }
    const unchangedComments = builtin.docs.find((d) => d.id === "owlgate/reviewer-new-comments");
    expect(unchangedComments?.estimatedTokens).toBeLessThanOrEqual(225);
    expect(unchangedComments?.body).toMatch(/`decision`:.*keep it and report nothing/);
    expect(unchangedComments?.body).not.toContain("docs/adr/");

    const full = loadRubricCatalog({ repoRoot: process.cwd(), repoMode: "worktree", ignoreGlobal: true });
    expect(full.warnings).toEqual([]);
    expect(full.docs.some((d) => d.id === "repo/adr-discipline")).toBe(true);

    for (const [role, stage] of [["reviewer", "review"], ["oracle", "plan"], ["oracle", "decide"]] as const) {
      const res = resolveEffectiveRubrics({
        policy: undefined,
        catalog: full.docs,
        role,
        stage,
        ...(stage === "review" ? { changedPaths: ["src/ports/store.ts"] } : {}),
        round: 1,
      }, glob);
      expect(res.overBudget, `${role}/${stage} exceeded token budget`).toBe(false);
      expect(res.renderedSection).not.toMatch(/\b(?:ponytail|delete-comment|poteto|pstack)\b/i);
    }

    const tinyDiffWithBundle = [
      "diff --git a/src/ports/store.ts b/src/ports/store.ts",
      "+++ b/src/ports/store.ts",
      "@@ -1,1 +1,4 @@",
      "+export const a = 1;",
      "+export const b = 2;",
      "+export const c = 3;",
      "diff --git a/bin/owlgate.bundle.mjs b/bin/owlgate.bundle.mjs",
      "+++ b/bin/owlgate.bundle.mjs",
      "@@ -1,1 +1,60 @@",
      ...Array.from({ length: 59 }, (_, i) => `+const bundleLine${i} = ${i};`),
    ].join("\n");
    const withAdrPrecheck = evaluateRubricPrechecks({
      docs: full.docs,
      stage: "review",
      unifiedDiff: tinyDiffWithBundle,
      companionPaths: ["src/ports/store.ts", "docs/adr/0011-smoke.md"],
    }, glob);
    const skippedReview = resolveEffectiveRubrics({
      policy: undefined,
      catalog: full.docs,
      role: "reviewer",
      stage: "review",
      changedPaths: ["src/ports/store.ts", "docs/adr/0011-smoke.md"],
      round: 1,
      precheckSkippedIds: withAdrPrecheck.skippedIds,
      precheckSections: withAdrPrecheck.sections,
    }, glob);
    expect(skippedReview.active.map((a) => a.doc.id)).toEqual(["owlgate/responsibility-ledger"]);
    expect(skippedReview.totalTokens).toBe(skippedReview.active[0]!.doc.estimatedTokens);
    expect(skippedReview.skipped.some((s) => s.doc.id === "owlgate/reviewer-lean-diff" && s.skipReason === "precheck_no_hits")).toBe(true);
    expect(skippedReview.skipped.some((s) => s.doc.id === "repo/adr-discipline" && s.skipReason === "precheck_no_hits")).toBe(true);

    const withoutAdrPrecheck = evaluateRubricPrechecks({
      docs: full.docs,
      stage: "review",
      unifiedDiff: tinyDiffWithBundle,
      companionPaths: ["src/ports/store.ts"],
    }, glob);
    const activeAdrReview = resolveEffectiveRubrics({
      policy: undefined,
      catalog: full.docs,
      role: "reviewer",
      stage: "review",
      changedPaths: ["src/ports/store.ts"],
      round: 1,
      precheckSkippedIds: withoutAdrPrecheck.skippedIds,
      precheckSections: withoutAdrPrecheck.sections,
    }, glob);
    expect(activeAdrReview.active.map((a) => a.doc.id)).toEqual(["owlgate/responsibility-ledger", "repo/adr-discipline"]);

    const depOnlyDiff = ["diff --git a/package.json b/package.json", "+++ b/package.json", "@@ -2,1 +2,2 @@", '+    "p-retry": "7.0.0",'].join("\n");
    const depOnlyPrecheck = evaluateRubricPrechecks({ docs: full.docs, stage: "review", unifiedDiff: depOnlyDiff, companionPaths: ["package.json"] }, glob);
    const depOnlyReview = resolveEffectiveRubrics({
      policy: undefined, catalog: full.docs, role: "reviewer", stage: "review", changedPaths: ["package.json"], round: 1,
      precheckSkippedIds: depOnlyPrecheck.skippedIds, precheckSections: depOnlyPrecheck.sections,
    }, glob);
    expect(depOnlyReview.active.map((a) => a.doc.id)).toContain("owlgate/responsibility-ledger");
  });
});
