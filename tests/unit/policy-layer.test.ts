import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadBundledL2Rules, loadPolicy, resolvePolicyForHook } from "../../src/adapters/fs/policy.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  decide,
  decideArbitration,
  evaluateLinesChanged,
  inferAuthorFamily,
  isGeneratedArtifactPath,
  pickModel,
  pickOracleModel,
  shouldReuseSession,
  sourceLinesChanged,
  totalLinesChanged,
  type AvailableModel,
} from "../../src/kernel/policy.js";
import { assessRisk } from "../../src/kernel/risk.js";

const glob = new PicomatchGlobMatcher();

const BASE_POLICY: OwlGatePolicy = {
  version: 1,
  enforce: true,
  roles: {
    oracle: [
      { agent: "claude", model: "claude-opus-5-5", effort: "xhigh" },
      { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh" },
    ],
    reviewer: [
      { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
      { agent: "claude", model: "claude-opus-5-5", effort: "high" },
    ],
  },
  review: {
    reviewer_family: "prefer_cross",
    arbitrate_after: 3,
    max_rounds: 6,
    rotate_after_rounds: 3,
    rotate_after_tokens: 400_000,
  },
  rules: [
    { when: { risk: "L2" }, then: { action: "human" } },
    { when: { paths: ["docs/**", "**/*.md", ".changeset/**"], only: true }, then: { action: "skip" } },
    { when: { paths: ["src/kernel/**", "schemas/**"] }, then: { action: "review", effort: "xhigh" } },
    { when: { lines_changed: ">800" }, then: { action: "review", effort: "xhigh" } },
    { default: null, then: { action: "review" } },
  ],
};

const BOTH_AVAILABLE: readonly AvailableModel[] = [
  { agent: "codex", model: "gpt-6.2-astra", family: "openai" },
  { agent: "claude", model: "claude-opus-5-5", family: "claude" },
];

describe("Phase 2: Pure policy engine (src/kernel/policy.ts)", () => {
  it("evaluates lines_changed comparators accurately", () => {
    expect(evaluateLinesChanged(">800", 801)).toBe(true);
    expect(evaluateLinesChanged(">800", 800)).toBe(false);
    expect(evaluateLinesChanged(">=800", 800)).toBe(true);
    expect(evaluateLinesChanged("<10", 9)).toBe(true);
    expect(evaluateLinesChanged("<=10", 10)).toBe(true);
    expect(evaluateLinesChanged("==42", 42)).toBe(true);
    expect(evaluateLinesChanged("invalid", 10)).toBe(false);
  });

  it("enforces top-to-bottom rule order with L2 priority over docs skip", () => {
    const res = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [{ path: "docs/migration.md", added: 5, deleted: 0 }],
        risk: "L2",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(res).toEqual(expect.objectContaining({ action: "human", ruleIndex: 0 }));
  });

  it("handles paths with only:true (all match vs mixed vs empty)", () => {
    const skipRes = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [
          { path: "README.md", added: 3, deleted: 1 },
          { path: "docs/guide/intro.txt", added: 10, deleted: 0 },
          { path: ".changeset/foo.md", added: 4, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(skipRes).toEqual(expect.objectContaining({ action: "skip", ruleIndex: 1 }));

    const mixedRes = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [
          { path: "README.md", added: 3, deleted: 1 },
          { path: "src/app.ts", added: 1, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(mixedRes).toEqual(expect.objectContaining({ action: "review", ruleIndex: 4 }));

    const emptyRes = decide(
      BASE_POLICY,
      {
        event: "manual",
        changedFiles: [],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(emptyRes).toEqual(expect.objectContaining({ action: "review", ruleIndex: 4 }));
  });

  it("applies path rule and lines_changed effort overrides in order", () => {
    const kernelHit = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [{ path: "src/kernel/policy.ts", added: 20, deleted: 0 }],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(kernelHit.action).toBe("review");
    if (kernelHit.action === "review") {
      expect(kernelHit.ruleIndex).toBe(2);
      expect(kernelHit.pick.effort).toBe("xhigh");
    }

    const largeDiffHit = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [{ path: "src/apps/cli/index.ts", added: 600, deleted: 201 }],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(largeDiffHit.action).toBe("review");
    if (largeDiffHit.action === "review") {
      expect(largeDiffHit.ruleIndex).toBe(3);
      expect(largeDiffHit.pick.effort).toBe("xhigh");
    }
  });

  it("ignores generated bundles/lockfiles for review effort escalation while staying fail-closed for skip rules", () => {
    expect(isGeneratedArtifactPath("bin/owlgate-worker.bundle.mjs")).toBe(true);
    expect(isGeneratedArtifactPath("package-lock.json")).toBe(true);
    expect(isGeneratedArtifactPath("src/contracts/validators.generated.mjs")).toBe(true);
    expect(isGeneratedArtifactPath("src/apps/plugin/worker.ts")).toBe(false);

    const mixedWithBundle = [
      { path: "src/apps/plugin/worker.ts", added: 100, deleted: 20 },
      { path: "bin/owlgate-worker.bundle.mjs", added: 900, deleted: 300 },
    ];
    expect(totalLinesChanged(mixedWithBundle)).toBe(1320);
    expect(sourceLinesChanged(mixedWithBundle)).toBe(120);

    // Does NOT falsely escalate >800 lines_changed to xhigh due to bundle churn
    const normalReview = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: mixedWithBundle,
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(normalReview.action).toBe("review");
    if (normalReview.action === "review") {
      expect(normalReview.ruleIndex).toBe(4);
      expect(normalReview.pick.effort).toBe("high");
    }

    // Generated-only change still counts raw lines (never drops to 0)
    const bundleOnly = [{ path: "bin/owlgate.bundle.mjs", added: 900, deleted: 50 }];
    expect(sourceLinesChanged(bundleOnly)).toBe(950);

    // Skip rules with lines_changed stay fail-closed using raw totalLinesChanged
    const skipByLinesPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        { when: { lines_changed: "<50" }, then: { action: "skip" } },
        { default: null, then: { action: "review" } },
      ],
    };
    const failClosed = decide(
      skipByLinesPolicy,
      {
        event: "push",
        changedFiles: [
          { path: "README.md", added: 2, deleted: 0 },
          { path: "bin/owlgate.bundle.mjs", added: 900, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(failClosed.action).toBe("review");

    // Human-review rules with lines_changed also use raw totalLinesChanged (F1 regression guard)
    const humanByLinesPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        { when: { lines_changed: ">800" }, then: { action: "human" } },
        { default: null, then: { action: "review" } },
      ],
    };
    const humanPreserved = decide(
      humanByLinesPolicy,
      {
        event: "manual",
        changedFiles: [
          { path: "package.json", added: 3, deleted: 0 },
          { path: "package-lock.json", added: 950, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(humanPreserved.action).toBe("human");

    // Equivalent first-match policy `<20 -> review, default -> human` also preserves human action (F1)
    const smallReviewElseHumanPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        { when: { lines_changed: "<20" }, then: { action: "review" } },
        { default: null, then: { action: "human" } },
      ],
    };
    const defaultHumanPreserved = decide(
      smallReviewElseHumanPolicy,
      {
        event: "manual",
        changedFiles: [
          { path: "package.json", added: 3, deleted: 0 },
          { path: "package-lock.json", added: 950, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(defaultHumanPreserved.action).toBe("human");

    // Implicit default review (no explicit default rule) matches explicit default effort (F13)
    const implicitDefaultPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [{ when: { lines_changed: ">800" }, then: { action: "review", effort: "xhigh" } }],
    };
    const implicitEffort = decide(
      implicitDefaultPolicy,
      {
        event: "manual",
        changedFiles: [
          { path: "package.json", added: 3, deleted: 0 },
          { path: "package-lock.json", added: 950, deleted: 0 },
        ],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(implicitEffort.action).toBe("review");
    if (implicitEffort.action === "review") {
      expect(implicitEffort.pick.effort).toBe("high");
    }

    // Implicit default review with `<20 -> low` matches explicit default review effort (F3)
    const smallLowPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [{ when: { lines_changed: "<20" }, then: { action: "review", effort: "low" } }],
    };
    const smallLowExplicitPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        { when: { lines_changed: "<20" }, then: { action: "review", effort: "low" } },
        { default: null, then: { action: "review" } },
      ],
    };
    const smallWithLockfileInput = {
      event: "manual" as const,
      changedFiles: [
        { path: "src/a.ts", added: 5, deleted: 0 },
        { path: "package-lock.json", added: 900, deleted: 0 },
      ],
      risk: "L0" as const,
      authorAgent: "claude",
      authorFamily: "claude",
      available: BOTH_AVAILABLE,
      reviewState: null,
    };
    const impSmall = decide(smallLowPolicy, smallWithLockfileInput, glob);
    const expSmall = decide(smallLowExplicitPolicy, smallWithLockfileInput, glob);
    expect(impSmall.action).toBe("review");
    expect(expSmall.action).toBe("review");
    if (impSmall.action === "review" && expSmall.action === "review") {
      expect(impSmall.pick.effort).toBe("low");
      expect(expSmall.pick.effort).toBe("low");
    }
  });

  it("supports event condition and then.model override", () => {
    const customPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      rules: [
        {
          when: { event: "pr_merge" },
          then: { action: "review", model: "claude-opus-5-5", effort: "xhigh" },
        },
        { default: true, then: { action: "skip" } },
      ],
    };

    const res = decide(
      customPolicy,
      {
        event: "pr_merge",
        changedFiles: [{ path: "src/a.ts", added: 5, deleted: 0 }],
        risk: "L0",
        authorAgent: "codex",
        authorFamily: "openai",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(res.action).toBe("review");
    if (res.action === "review") {
      expect(res.ruleIndex).toBe(0);
      expect(res.pick.agent).toBe("claude");
      expect(res.pick.model).toBe("claude-opus-5-5");
      expect(res.pick.effort).toBe("xhigh");
      expect(res.pick.crossFamily).toBe(true);
    }
  });

  it("skips unavailable candidates in order", () => {
    const policyWithUnavailable: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: {
        ...BASE_POLICY.roles,
        reviewer: [
          { agent: "codex", model: "gpt-99-missing", effort: "high" },
          { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
          { agent: "claude", model: "claude-opus-5-5", effort: "high" },
        ],
      },
    };
    const pick = pickModel(policyWithUnavailable.roles.reviewer, BOTH_AVAILABLE, "claude");
    expect(pick).toEqual({
      agent: "codex",
      model: "gpt-6.2-astra",
      effort: "high",
      family: "openai",
      crossFamily: true,
    });
  });

  it("handles reviewer_family: prefer_cross (cross hit and same-family fallback)", () => {
    const cross = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [{ path: "src/x.ts", added: 10, deleted: 0 }],
        risk: "L0",
        authorAgent: "codex",
        authorFamily: "openai",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(cross.action).toBe("review");
    if (cross.action === "review") {
      expect(cross.pick.agent).toBe("claude");
      expect(cross.pick.family).toBe("claude");
      expect(cross.pick.crossFamily).toBe(true);
    }

    const fallback = decide(
      BASE_POLICY,
      {
        event: "push",
        changedFiles: [{ path: "src/x.ts", added: 10, deleted: 0 }],
        risk: "L0",
        authorAgent: "codex",
        authorFamily: "openai",
        available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        reviewState: null,
      },
      glob,
    );
    expect(fallback.action).toBe("review");
    if (fallback.action === "review") {
      expect(fallback.pick.agent).toBe("codex");
      expect(fallback.pick.model).toBe("gpt-6.2-astra");
      expect(fallback.pick.crossFamily).toBe(false);
      expect(fallback.reason).toContain("无可用跨家族模型，已用同家族 gpt-6.2-astra");
    }
  });

  it("handles reviewer_family: require_cross and any", () => {
    const requireCrossPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      review: { ...BASE_POLICY.review, reviewer_family: "require_cross" },
    };
    const blocked = decide(
      requireCrossPolicy,
      {
        event: "push",
        changedFiles: [{ path: "src/x.ts", added: 10, deleted: 0 }],
        risk: "L0",
        authorAgent: "codex",
        authorFamily: "openai",
        available: [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        reviewState: null,
      },
      glob,
    );
    expect(blocked.action).toBe("no_model");

    const anyPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      review: { ...BASE_POLICY.review, reviewer_family: "any" },
    };
    const anyRes = decide(
      anyPolicy,
      {
        event: "push",
        changedFiles: [{ path: "src/x.ts", added: 10, deleted: 0 }],
        risk: "L0",
        authorAgent: "codex",
        authorFamily: "openai",
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(anyRes.action).toBe("review");
    if (anyRes.action === "review") {
      expect(anyRes.pick.agent).toBe("codex");
      expect(anyRes.pick.crossFamily).toBe(false);
    }
  });

  it("treats unknown authorFamily as any with explicit note and handles empty availability", () => {
    const unknownAuthor = decide(
      BASE_POLICY,
      {
        event: "manual",
        changedFiles: [{ path: "src/x.ts", added: 5, deleted: 0 }],
        risk: "L0",
        authorAgent: "antigravity",
        authorFamily: inferAuthorFamily("antigravity"),
        available: BOTH_AVAILABLE,
        reviewState: null,
      },
      glob,
    );
    expect(unknownAuthor.action).toBe("review");
    if (unknownAuthor.action === "review") {
      expect(unknownAuthor.pick.crossFamily).toBeNull();
      expect(unknownAuthor.reason).toContain("作者家族未知");
    }

    const noModels = decide(
      BASE_POLICY,
      {
        event: "manual",
        changedFiles: [{ path: "src/x.ts", added: 5, deleted: 0 }],
        risk: "L0",
        authorAgent: "claude",
        authorFamily: "claude",
        available: [],
        reviewState: null,
      },
      glob,
    );
    expect(noModels).toEqual(expect.objectContaining({ action: "no_model", role: "reviewer" }));
  });

  it("picks Oracle model without family exclusion and computes reuseSession thresholds", () => {
    const oraclePick = pickOracleModel(BASE_POLICY, BOTH_AVAILABLE);
    expect(oraclePick).toEqual({
      agent: "claude",
      model: "claude-opus-5-5",
      effort: "xhigh",
      family: "claude",
      crossFamily: null,
    });
    const arb = decideArbitration(BASE_POLICY, BOTH_AVAILABLE, "reached arbitrate_after");
    expect(arb.action).toBe("arbitrate");

    expect(shouldReuseSession(BASE_POLICY, null)).toBe(false);
    expect(
      shouldReuseSession(BASE_POLICY, { round: 1, reviewerAlive: true, totalTokens: 120_000 }),
    ).toBe(true);
    expect(
      shouldReuseSession(BASE_POLICY, { round: 3, reviewerAlive: true, totalTokens: 120_000 }),
    ).toBe(false);
    expect(
      shouldReuseSession(BASE_POLICY, { round: 1, reviewerAlive: true, totalTokens: 400_000 }),
    ).toBe(false);
    expect(
      shouldReuseSession(BASE_POLICY, { round: 1, reviewerAlive: false, totalTokens: 10_000 }),
    ).toBe(false);
  });
});

describe("Phase 2: Risk assessment (src/kernel/risk.ts)", () => {
  it("classifies L2 paths from policy/l2-rules.yaml, blocks downgrade, and detects policy relaxation", () => {
    const l2Rules = loadBundledL2Rules(process.cwd());
    const authRisk = assessRisk(
      { changedPaths: ["auth/token.ts"], modelProposedTier: "L0" },
      l2Rules,
      glob,
    );
    expect(authRisk.tier).toBe("L2");
    expect(authRisk.autoDecisionAllowed).toBe(false);
    expect(authRisk.matchedRuleIds).toContain("L2-PATH-AUTH");

    const escalated = assessRisk(
      { changedPaths: ["src/normal.ts"], modelProposedTier: "L1" },
      l2Rules,
      glob,
    );
    expect(escalated.tier).toBe("L1");
    expect(escalated.deterministicTier).toBe("L0");

    const relaxed = assessRisk(
      {
        changedPaths: [".owlgate/policy.yaml"],
        policyDiff: {
          previous: BASE_POLICY,
          next: { ...BASE_POLICY, enforce: false },
        },
      },
      l2Rules,
      glob,
    );
    expect(relaxed.tier).toBe("L2");
    expect(relaxed.matchedRuleIds).toContain("L2-BUILTIN-GATE-RELAXATION");
  });
});

describe("Phase 2: Policy loader & CLI (`policy test`, `why`)", () => {
  it("loads built-in policy/default.yaml and rejects invalid .owlgate/policy.yaml without silent fallback", () => {
    const repo = mkdtempSync(join(tmpdir(), "owlgate-policy-loader-"));
    try {
      const def = loadPolicy(repo);
      expect(def.ok).toBe(true);
      if (def.ok) {
        expect(def.source).toBe("default");
        expect(def.policy.version).toBe(1);
        expect(def.policy.enforce).toBe(true);
      }

      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      const badPath = join(repo, ".owlgate", "policy.yaml");
      writeFileSync(
        badPath,
        [
          "version: 1",
          "enforce: true",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
          "  reviewer: [{ agent: codex, model: gpt-6.2-astra }]",
          "review:",
          "  reviewer_family: invalid_mode",
          "rules:",
          "  - default:",
          "    then: { action: review }",
        ].join("\n"),
        "utf8",
      );

      const loaded = loadPolicy(repo);
      expect(loaded.ok).toBe(false);
      if (!loaded.ok) {
        expect(loaded.path).toBe(badPath);
        expect(loaded.error).toContain(badPath);
        expect(loaded.error).toContain("/review/reviewer_family");
      }

      const hookRes = resolvePolicyForHook(repo);
      expect(hookRes.passThrough).toBe(true);
      if (hookRes.passThrough) {
        expect(hookRes.notifyBody).toContain("/review/reviewer_family");
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("runs `owlgate policy test` and `owlgate why` on temp git repos (review, md-only skip, invalid config)", async () => {
    const repo = mkdtempSync(join(tmpdir(), "owlgate-policy-cli-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repo });
      writeFileSync(join(repo, "README.md"), "# init\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repo, stdio: "ignore" });

      const fakeOrca = {
        listInstalledAgents: async () => [
          { id: "codex", name: "Codex" },
          { id: "claude", name: "Claude" },
        ],
        listModels: async (agent: string) =>
          agent === "codex"
            ? [{ agent: "codex", model: "gpt-6.2-astra", family: "openai" }]
            : [{ agent: "claude", model: "claude-opus-5-5", family: "claude" }],
        listAgents: async () => [{ agent: "claude", state: "working" }],
      };

      // 1. Single .md edit -> skip
      writeFileSync(join(repo, "README.md"), "# updated\n", "utf8");
      const mdRes = await runCli(["policy", "test", "--json"], { cwd: repo, orca: fakeOrca });
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.output.data).toEqual(
        expect.objectContaining({
          action: "skip",
          ruleIndex: 1,
        }),
      );

      // 2. Kernel code edit -> review with cross-family codex model using candidate default effort (high)
      mkdirSync(join(repo, "src", "kernel"), { recursive: true });
      writeFileSync(join(repo, "src", "kernel", "foo.ts"), "export const a = 1;\n", "utf8");
      const codeRes = await runCli(["policy", "test", "--json"], { cwd: repo, orca: fakeOrca });
      expect(codeRes.exitCode).toBe(0);
      expect(codeRes.output.data).toEqual(
        expect.objectContaining({
          action: "review",
          ruleIndex: 2,
          agent: "codex",
          model: "gpt-6.2-astra",
          effort: "high",
          family: "openai",
          crossFamily: true,
        }),
      );

      // 3. `why` via piped `policy test --json` output and direct invocation
      const whyPiped = await runCli(["why", "--json"], {
        cwd: repo,
        stdinText: JSON.stringify(codeRes.output),
      });
      expect(whyPiped.exitCode).toBe(0);
      expect(whyPiped.output.data?.["summary"]).toContain("codex/gpt-6.2-astra");
      expect(whyPiped.output.data?.["summary"]).toContain("跨家族");

      const whyDirect = await runCli(["why", "--json"], { cwd: repo, orca: fakeOrca });
      expect(whyDirect.exitCode).toBe(0);
      expect(whyDirect.output.data?.["action"]).toBe("review");

      // 4. Invalid .owlgate/policy.yaml -> exits 2 with file & field error
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\nroles:\n  oracle: []\n  reviewer: []\nrules:\n  - when: { lines_changed: 'not-a-cmp' }\n    then: { action: review }\n",
        "utf8",
      );
      const errRes = await runCli(["policy", "test", "--json"], { cwd: repo, orca: fakeOrca });
      expect(errRes.exitCode).toBe(2);
      expect(errRes.output.ok).toBe(false);
      expect(errRes.output.error?.message).toMatch(/\.owlgate[\\/]policy\.yaml/);
      expect(errRes.output.error?.message).toContain("/rules/0/when/lines_changed");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
