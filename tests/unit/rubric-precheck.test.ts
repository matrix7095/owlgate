import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { countNonGeneratedAddedLines, countUnifiedDiffAddedLines, evaluateRubricPrechecks } from "../../src/kernel/rubric-precheck.js";
import { validateRubricDocument, type RubricDocument } from "../../src/kernel/rubrics.js";

const glob = new PicomatchGlobMatcher();

function makeDoc(
  frontmatter: Record<string, unknown>,
  ns: "owlgate" | "user" | "repo" = "repo",
  body = "Check concrete condition.",
): RubricDocument {
  const res = validateRubricDocument(frontmatter, body, ns, `test/${String(frontmatter["id"])}.md`);
  if (!res.ok) throw new Error(res.error);
  return res.doc;
}

describe("Declarative rubric prechecks", () => {
  it("counts only non-generated added lines inside unified diff hunks", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,5 @@",
      " const keep = 1;",
      "-const oldVal = 2;",
      "+const a = 1;",
      "+const b = 2;",
      "+const c = 3;",
      "diff --git a/bin/owlgate.bundle.mjs b/bin/owlgate.bundle.mjs",
      "--- a/bin/owlgate.bundle.mjs",
      "+++ b/bin/owlgate.bundle.mjs",
      "@@ -1,1 +1,40 @@",
      ...Array.from({ length: 39 }, (_, i) => `+export const gen_${i} = ${i};`),
      "diff --git a/package-lock.json b/package-lock.json",
      "--- a/package-lock.json",
      "+++ b/package-lock.json",
      "@@ -1,1 +1,10 @@",
      ...Array.from({ length: 9 }, (_, i) => `+"pkg-${i}": "1.0.0",`),
    ].join("\n");

    expect(countUnifiedDiffAddedLines(diff)).toBe(3);
    expect(countUnifiedDiffAddedLines("")).toBe(0);
    expect(countNonGeneratedAddedLines([
      { path: "src/a.ts", added: 4 },
      { path: "bin/owlgate.bundle.mjs", added: 500 },
      { path: "package-lock.json", added: 80 },
      { path: "src/contracts/types.generated.ts", added: 30 },
    ])).toBe(4);
  });

  it("evaluates missing_companion_path, min_added_lines, and diff_new_comments on review stage and fails open when inputs are omitted", () => {
    const adrDoc = makeDoc({
      id: "repo/adr-check",
      version: 1,
      description: "Require ADR",
      roles: ["oracle", "reviewer"],
      stages: ["plan", "review"],
      precheck: { kind: "missing_companion_path", globs: ["docs/adr/*.md"] },
    }, "repo");

    const leanDoc = makeDoc({
      id: "owlgate/lean-check",
      version: 1,
      description: "Lean diff",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "min_added_lines", threshold: 15 },
    }, "owlgate");

    const commentDoc = makeDoc({
      id: "owlgate/comment-check",
      version: 1,
      description: "Comments",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "diff_new_comments" },
    }, "owlgate");

    const smallDiffWithBundle = [
      "diff --git a/src/ports/store.ts b/src/ports/store.ts",
      "+++ b/src/ports/store.ts",
      "@@ -1,1 +1,4 @@",
      "+export const x = 1;",
      "+export const y = 2;",
      "+export const z = 3;",
      "diff --git a/bin/owlgate.bundle.mjs b/bin/owlgate.bundle.mjs",
      "+++ b/bin/owlgate.bundle.mjs",
      "@@ -1,1 +1,50 @@",
      ...Array.from({ length: 49 }, (_, i) => `+const g${i} = ${i};`),
    ].join("\n");

    const hit = evaluateRubricPrechecks({
      docs: [adrDoc, leanDoc, commentDoc],
      stage: "review",
      unifiedDiff: smallDiffWithBundle,
      companionPaths: ["src/ports/store.ts", "docs/adr/0011-test.md"],
    }, glob);
    expect(hit.skippedIds.has("repo/adr-check")).toBe(true);
    expect(hit.skippedIds.has("owlgate/lean-check")).toBe(true);
    expect(hit.skippedIds.has("owlgate/comment-check")).toBe(true);

    const largeDiffWithComment = [
      "diff --git a/src/ports/store.ts b/src/ports/store.ts",
      "+++ b/src/ports/store.ts",
      "@@ -1,1 +1,18 @@",
      "+// redundant comment",
      ...Array.from({ length: 16 }, (_, i) => `+export const n${i} = ${i};`),
    ].join("\n");

    const active = evaluateRubricPrechecks({
      docs: [adrDoc, leanDoc, commentDoc],
      stage: "review",
      unifiedDiff: largeDiffWithComment,
      companionPaths: ["src/ports/store.ts"],
    }, glob);
    expect(active.skippedIds.size).toBe(0);
    expect(active.sections.get("owlgate/comment-check")).toContain("1 hit)");

    // Non-diff stages never skip diff prechecks
    const planStage = evaluateRubricPrechecks({
      docs: [adrDoc, leanDoc, commentDoc],
      stage: "plan",
      unifiedDiff: smallDiffWithBundle,
      companionPaths: ["docs/adr/0011-test.md"],
    }, glob);
    expect(planStage.skippedIds.size).toBe(0);

    // Omitted diff/paths fail open rather than falsely skipping
    const failOpen = evaluateRubricPrechecks({
      docs: [adrDoc, leanDoc, commentDoc],
      stage: "review",
    }, glob);
    expect(failOpen.skippedIds.size).toBe(0);

    // Fallback to addedLines when unifiedDiff is undefined
    const fallbackLines = evaluateRubricPrechecks({
      docs: [leanDoc],
      stage: "review",
      addedLines: 5,
    }, glob);
    expect(fallbackLines.skippedIds.has("owlgate/lean-check")).toBe(true);
  });

  it("validates precheck namespace, stage compatibility, and parameter bounds", () => {
    const repoCompanion = validateRubricDocument({
      id: "repo/adr",
      version: 1,
      description: "ADR",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "missing_companion_path", globs: ["docs/adr/*.md"] },
    }, "Body", "repo", ".owlgate/rubrics/adr.md");
    expect(repoCompanion.ok).toBe(true);

    const userMinLines = validateRubricDocument({
      id: "user/min-lines",
      version: 1,
      description: "Min lines",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "min_added_lines", threshold: 20 },
    }, "Body", "user", "user/min-lines.md");
    expect(userMinLines.ok).toBe(true);

    const repoComments = validateRubricDocument({
      id: "repo/comments",
      version: 1,
      description: "Disallowed",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "diff_new_comments" },
    }, "Body", "repo", ".owlgate/rubrics/comments.md");
    expect(repoComments.ok).toBe(false);

    const nonReviewPrecheck = validateRubricDocument({
      id: "repo/plan-only",
      version: 1,
      description: "Inert precheck",
      roles: ["oracle"],
      stages: ["plan"],
      precheck: { kind: "min_added_lines", threshold: 10 },
    }, "Body", "repo", ".owlgate/rubrics/plan-only.md");
    expect(nonReviewPrecheck.ok).toBe(false);

    const emptyGlobs = validateRubricDocument({
      id: "repo/bad-globs",
      version: 1,
      description: "Empty globs",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "missing_companion_path", globs: [] },
    }, "Body", "repo", ".owlgate/rubrics/bad-globs.md");
    expect(emptyGlobs.ok).toBe(false);

    const zeroThreshold = validateRubricDocument({
      id: "repo/bad-threshold",
      version: 1,
      description: "Zero threshold",
      roles: ["reviewer"],
      stages: ["review"],
      precheck: { kind: "min_added_lines", threshold: 0 },
    }, "Body", "repo", ".owlgate/rubrics/bad-threshold.md");
    expect(zeroThreshold.ok).toBe(false);
  });
});
