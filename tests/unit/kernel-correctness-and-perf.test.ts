import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import { scanUnifiedDiffNewComments } from "../../src/kernel/comment-scan.js";
import { isValidIanaTimezone, parseUntilMs } from "../../src/kernel/delegation.js";
import { matchGatedShellCommands } from "../../src/kernel/hook-match.js";
import { validateOracleConclusionSemantics } from "../../src/kernel/oracle-check.js";
import { parsePlanMarkdownSections } from "../../src/kernel/plan-sections.js";
import { decide, isGeneratedArtifactPath, pickOracleModel } from "../../src/kernel/policy.js";
import { assessRisk } from "../../src/kernel/risk.js";
import { filterGeneratedUnifiedDiff } from "../../src/kernel/review-diff.js";
import { validateReviewerConclusionSemantics } from "../../src/kernel/review-check.js";
import { extractUnifiedDiffPath } from "../../src/kernel/utils.js";
import { isPrGovernanceGeneratedFile } from "../../tools/check-pr-governance.js";
import { sourceRoot } from "../helpers/source-root.js";

describe("Kernel PR 1: correctness, generated-path safety, and delegation/policy performance", () => {
  it("matches gh pr create/merge across -R/--repo/--hostname flags while ignoring non-pr commands", () => {
    for (const [cmd, event, matched] of [
      ["gh -R matrix7095/owlgate pr merge 42 --squash", "pr_merge", "gh pr merge"],
      ["gh --repo matrix7095/owlgate pr create --fill", "pr_create", "gh pr create"],
      ["gh --hostname ghe.corp -R o/r pr -R o/r2 merge 7", "pr_merge", "gh pr merge"],
      ["gh --repo=o/r pr create", "pr_create", "gh pr create"],
    ] as const) expect(matchGatedShellCommands(cmd)).toEqual([{ event, matched, dirs: [] }]);
    for (const cmd of ["gh -R o/r issue create", "gh -R", 'echo "gh -R o/r pr merge 1"']) expect(matchGatedShellCommands(cmd)).toEqual([]);
  });

  it("keeps kernel isGeneratedArtifactPath repo-agnostic while check-pr-governance excludes OwlGate repo dirs", () => {
    for (const p of ["src/contracts/validators.generated.d.mts", "src/types.generated.d.ts"]) expect(isGeneratedArtifactPath(p)).toBe(true);
    const nonGen = ["src/contracts/Token.sol", "src/contracts/api.ts", "app/generated/handwritten.ts"];
    for (const p of nonGen) expect(isGeneratedArtifactPath(p)).toBe(false);
    const filtered = filterGeneratedUnifiedDiff([...nonGen, "bin/owlgate.bundle.mjs"].map((p) => `diff --git a/${p} b/${p}\n+++ b/${p}\n@@ -1 +1 @@\n+// x\n`).join(""));
    for (const p of nonGen) expect(filtered).toContain(p);
    expect(filtered).toContain("Omitted generated artifact diff(s): bin/owlgate.bundle.mjs");
    for (const p of ["src/contracts/index.ts", "src/apps/plugin/i18n/generated/messages.js", "src/contracts/{old.ts => new.ts}"]) expect(isPrGovernanceGeneratedFile(p)).toBe(true);
    expect(isPrGovernanceGeneratedFile("src/kernel/policy.ts")).toBe(false);
  });

  it("rejects duplicate Reviewer finding IDs and duplicate Oracle arbitration ruling IDs", () => {
    const sha = "0123456789abcdef", mkF = (id: string, sev: "blocker" | "minor") => ({ id, severity: sev, file: "src/a.ts", line: 1, claim: "bug", evidence: "ev", repro: null, acceptance_criteria: sev === "blocker" ? "fix" : null, prior_id: null });
    const revDup = validateReviewerConclusionSemantics({ verdict: "BLOCK", head_sha: sha, summary: "dup", findings: [mkF("F1", "blocker"), mkF("F1", "minor")], resolved_prior_ids: [] }, sha);
    expect(revDup.ok).toBe(false); if (!revDup.ok) expect(revDup.errors.join(" ")).toContain('duplicate finding id "F1" in reviewer conclusion');
    const arbDup = validateOracleConclusionSemantics({ kind: "arbitrate", result: "RULED", rulings: [{ finding_id: "F1", ruling: "upheld", reason: "a" }, { finding_id: "F1", ruling: "overruled", reason: "b" }] }, { kind: "arbitrate", openFindingIds: ["F1"] });
    expect(arbDup.ok).toBe(false); if (!arbDup.ok) expect(arbDup.errors.join(" ")).toContain('duplicate ruling for finding_id "F1"');
  });

  it("caches valid Intl.DateTimeFormat in parseUntilMs, skips invalid zones, and keeps every src/kernel file <=400 LOC", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      for (const _ of [1, 2]) expect(isValidIanaTimezone("Invalid/No_Such_Zone")).toBe(false);
      const baseMs = Date.parse("2026-03-08T05:00:00Z"), first = parseUntilMs("09:00", "Pacific/Auckland", baseMs), c1 = spy.mock.calls.length;
      expect(first).not.toBeNull(); expect(parseUntilMs("10:30", "Pacific/Auckland", baseMs)).not.toBeNull();
      expect(c1).toBeLessThanOrEqual(4); expect(spy.mock.calls.length).toBe(c1);
    } finally { spy.mockRestore(); }
    const kDir = join(sourceRoot(), "src", "kernel");
    for (const f of readdirSync(kDir).filter((n) => n.endsWith(".ts"))) expect(readFileSync(join(kDir, f), "utf8").split("\n").length, f).toBeLessThanOrEqual(400);
  });

  it("preserves unified-diff headers, .mts/.yaml comments, cross-family modes, and empty-cmd risk skip", () => {
    expect(extractUnifiedDiffPath('diff --git "a/dir 1/a.ts" "b/dir 1/a.ts"\r\n+++ "b/dir 1/a.ts"\r\n')).toBe("dir 1/a.ts");
    expect(extractUnifiedDiffPath("diff --git a/old.ts b/old.ts\n--- a/old.ts\n+++ /dev/null\n")).toBe("old.ts");
    expect(extractUnifiedDiffPath("diff --git a/old.ts b/old.ts\n--- a/old.ts\n+++ /dev/null\n", { skipDeleted: true })).toBeNull();
    for (const d of ["diff --git a/a.mts b/a.mts\n+++ b/a.mts\n@@ -1 +1,2 @@\n+// shortcut: x\n+const a = 1;\n", "diff --git a/p.yaml b/p.yaml\n+++ b/p.yaml\n@@ -1 +1,2 @@\n+# TODO: drop\n+version: 1\n"]) expect(scanUnifiedDiffNewComments(d).totalHits).toBe(1);
    expect(parsePlanMarkdownSections("# A\n````md\n# Inside fence\n```\n````\n## B\nbody").map((s) => s.heading)).toEqual(["A", "B"]);
    const pol: OwlGatePolicy = { version: 1, quota: { agents: { codex: { session: 20, weekly: 20 } } }, roles: { oracle: [{ agent: "codex", model: "gpt-6.2-astra" }, { agent: "claude", model: "claude-opus-5-5" }], reviewer: [{ agent: "codex", model: "gpt-6.2-astra" }, { agent: "claude", model: "claude-opus-5-5" }] }, rules: [{ default: null, then: { action: "review" } }] };
    const avail = [{ agent: "codex", model: "gpt-6.2-astra", family: "openai", quota: { sessionRemainingPct: 10 } }, { agent: "claude", model: "claude-opus-5-5", family: "claude", quota: { sessionRemainingPct: 90 } }];
    for (const mode of ["any", "require_cross", "prefer_cross"] as const) {
      const p = { ...pol, cross_family: { reviewer: mode, oracle: mode } };
      expect(decide(p, { event: "manual", changedFiles: [{ path: "src/a.ts", added: 2, deleted: 0 }], risk: "L1", authorAgent: "claude", authorFamily: "claude", available: avail, reviewState: null }, { match: () => true }).action).toBe("review");
      expect(pickOracleModel(p, avail, { authorFamily: "claude" })).not.toBeNull();
    }
    expect(assessRisk({ changedPaths: ["src/a.ts"], commands: [] }, { version: 1, path_globs: [], command_patterns: [{ id: "L2-BAD", regex: "(", reason: "broken" }], change_types: [] }, { match: () => false }).tier).toBe("L0");
  });
});
