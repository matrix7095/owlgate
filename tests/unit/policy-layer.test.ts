import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import {
  computePolicyFileHash,
  loadBundledL2Rules,
  loadPolicy,
  resolveEffectiveRepoPolicyPath,
  resolveGlobalPolicyPath,
  resolvePolicyForHook,
} from "../../src/adapters/fs/policy.js";
import { applyPolicyPatch, promotePolicyKeys, unsetPolicyKeys } from "../../src/adapters/fs/policy-writer.js";
import { resolvePrimaryRepoRoot, resolveRepoRoot } from "../../src/adapters/git/index.js";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";
import { evaluateToolBeforeHook } from "../../src/apps/plugin/hook.js";
import { resolvePolicyDiffForRange, resolvePolicyForRef, resolvePreviewPolicyDiff } from "../../src/apps/cli/commands/review-helpers.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { OwlGatePolicy } from "../../src/contracts/index.js";
import {
  decide,
  evaluateLinesChanged,
  inferAuthorFamily,
  isGeneratedArtifactPath,
  pickModel,
  pickOracleModel,
  resolveCrossFamilyConfig,
  shouldReuseSession,
  sourceLinesChanged,
  totalLinesChanged,
  type AvailableModel,
} from "../../src/kernel/policy.js";
import { assessRisk, detectPolicyRelaxation } from "../../src/kernel/risk.js";
import { buildV1PanelSnapshot, policyObjectToSummaryView } from "../../src/apps/plugin/v1-panel-service.js";
import { saveLocalScopedPolicyPatch } from "../../src/apps/plugin/policy-scope-store.js";
import { stepReviewLoop } from "../../src/kernel/review-loop.js";

const glob = new PicomatchGlobMatcher();

const BASE_POLICY: OwlGatePolicy = {
  version: 1,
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
  cross_family: {
    reviewer: "prefer_cross",
    oracle: "prefer_cross",
  },
  review: {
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

    const bundleOnly = [{ path: "bin/owlgate.bundle.mjs", added: 900, deleted: 50 }];
    expect(sourceLinesChanged(bundleOnly)).toBe(950);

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
      expect(fallback.reason).toContain("No cross-family model available; fell back to same-family gpt-6.2-astra");
    }
  });

  it("handles cross_family.reviewer: require_cross and any", () => {
    const requireCrossPolicy: OwlGatePolicy = {
      ...BASE_POLICY,
      cross_family: { reviewer: "require_cross", oracle: "prefer_cross" },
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
      cross_family: { reviewer: "any", oracle: "prefer_cross" },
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
      expect(unknownAuthor.reason).toContain("Author family unknown");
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
          next: { ...BASE_POLICY, cross_family: { reviewer: "any", oracle: "prefer_cross" } },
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
        expect(def.policy.roles.reviewer.length).toBeGreaterThan(0);
      }

      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      const badPath = join(repo, ".owlgate", "policy.yaml");
      writeFileSync(
        badPath,
        [
          "version: 1",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
          "  reviewer: [{ agent: codex, model: gpt-6.2-astra }]",
          "cross_family:",
          "  reviewer: invalid_mode",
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
        expect(loaded.error).toContain("/cross_family/reviewer");
      }

      const hookRes = resolvePolicyForHook(repo);
      expect(hookRes.passThrough).toBe(true);
      if (hookRes.passThrough) {
        expect(hookRes.notifyBody).toContain("/cross_family/reviewer");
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

      writeFileSync(join(repo, "README.md"), "# updated\n", "utf8");
      const mdRes = await runCli(["policy", "test", "--json"], { cwd: repo, env: {}, orca: fakeOrca });
      expect(mdRes.exitCode).toBe(0);
      expect(mdRes.output.data).toEqual(
        expect.objectContaining({
          action: "skip",
          ruleIndex: 1,
        }),
      );

      mkdirSync(join(repo, "src", "kernel"), { recursive: true });
      writeFileSync(join(repo, "src", "kernel", "foo.ts"), "export const a = 1;\n", "utf8");
      const codeRes = await runCli(["policy", "test", "--json"], { cwd: repo, env: {}, orca: fakeOrca });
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
          oracle: expect.objectContaining({
            agent: "codex",
            model: "gpt-6.2-astra",
            family: "openai",
            crossFamily: true,
          }),
        }),
      );

      const whyPiped = await runCli(["why", "--json"], {
        cwd: repo,
        stdinText: JSON.stringify(codeRes.output),
      });
      expect(whyPiped.exitCode).toBe(0);
      expect(whyPiped.output.data?.["summary"]).toContain("codex/gpt-6.2-astra");
      expect(whyPiped.output.data?.["summary"]).toContain("cross-family");

      const whyDirect = await runCli(["why", "--json"], { cwd: repo, orca: fakeOrca });
      expect(whyDirect.exitCode).toBe(0);
      expect(whyDirect.output.data?.["action"]).toBe("review");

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

describe("B1: Role-level cross_family, RoleCandidate.enabled, and review fixes", () => {
  it("applies cross_family.oracle (prefer_cross, avoidFamily, require_cross, any) and reviewer alias precedence", () => {
    const threeFamilies: readonly AvailableModel[] = [...BOTH_AVAILABLE, { agent: "gemini", model: "gemini-3-pro", family: "gemini" }];
    const policy3: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: { ...BASE_POLICY.roles, oracle: [...BASE_POLICY.roles.oracle, { agent: "gemini", model: "gemini-3-pro", effort: "xhigh" }] },
      cross_family: { reviewer: "require_cross", oracle: "prefer_cross" },
    };
    expect(resolveCrossFamilyConfig(policy3).reviewer).toBe("require_cross");
    expect(pickOracleModel(policy3, threeFamilies, { authorFamily: "claude", avoidFamily: "openai" })).toEqual(expect.objectContaining({ agent: "gemini", crossFamily: true }));
    expect(pickOracleModel(policy3, BOTH_AVAILABLE, { authorFamily: "claude", avoidFamily: "openai" })).toEqual(expect.objectContaining({ agent: "codex", crossFamily: true }));

    const onlyClaude = BOTH_AVAILABLE.filter((m) => m.family === "claude");
    expect(pickOracleModel(policy3, onlyClaude, { authorFamily: "claude" })).toEqual(expect.objectContaining({ agent: "claude", crossFamily: false }));

    const strictOracle: OwlGatePolicy = { ...policy3, cross_family: { reviewer: "prefer_cross", oracle: "require_cross" } };
    expect(pickOracleModel(strictOracle, onlyClaude, { authorFamily: "claude" })).toBeNull();

    const anyOracle: OwlGatePolicy = { ...policy3, cross_family: { reviewer: "prefer_cross", oracle: "any" } };
    expect(pickOracleModel(anyOracle, BOTH_AVAILABLE, { authorFamily: "claude" })).toEqual(expect.objectContaining({ agent: "claude", crossFamily: false }));
  });

  it("skips disabled candidates (including then.model pins), rotates session on model change, preserves enabled in panel summary, and attributes L2 accurately", () => {
    const disabledFirst: OwlGatePolicy = {
      ...BASE_POLICY,
      roles: {
        oracle: [{ agent: "claude", model: "claude-opus-5-5", effort: "xhigh", enabled: false }, { agent: "codex", model: "gpt-6.2-astra", effort: "xhigh", enabled: true }],
        reviewer: [{ agent: "codex", model: "gpt-6.2-astra", effort: "high", enabled: false }, { agent: "claude", model: "claude-opus-5-5", effort: "high" }],
      },
      rules: [{ when: { paths: ["pinned/**"] }, then: { action: "review", model: "gpt-6.2-astra" } }, { default: null, then: { action: "review" } }],
    };
    expect(pickOracleModel(disabledFirst, BOTH_AVAILABLE)?.agent).toBe("codex");
    expect(pickOracleModel({ ...disabledFirst, roles: { ...disabledFirst.roles, oracle: disabledFirst.roles.oracle.map((c) => ({ ...c, enabled: false })) } }, BOTH_AVAILABLE)).toBeNull();
    expect(
      decide(disabledFirst, { event: "push", changedFiles: [{ path: "pinned/a.ts", added: 1, deleted: 0 }], risk: "L0", authorAgent: "claude", authorFamily: "claude", available: BOTH_AVAILABLE, reviewState: null }, glob),
    ).toEqual(expect.objectContaining({ action: "no_model", role: "reviewer", reason: expect.stringContaining("gpt-6.2-astra") }));

    const loopRes = stepReviewLoop(
      { caseId: "rev-1", repo: "r", branch: "b", worktreePath: "/w", round: 1, lastReviewedSha: "a", lastVerdict: "BLOCK", openFindings: [], arbitrations: 0, reviewer: { agent: "codex", model: "gpt-old", family: "openai", terminalHandle: "term_old", sessionId: null, dispatchId: null } },
      { type: "start_round", headSha: "b", reviewerAlive: true, totalTokens: null, selectedAgent: "codex", selectedModel: "gpt-new" },
      { arbitrateAfter: 3, maxRounds: 6, rotateAfterRounds: 3, rotateAfterTokens: 400_000 },
    );
    expect(loopRes.action).toEqual(expect.objectContaining({ kind: "dispatch_new", closePreviousTerminal: "term_old" }));

    const summary = policyObjectToSummaryView(disabledFirst, "repo", "policy.yaml");
    expect(summary.reviewerCandidates[0]?.enabled).toBe(false);
    expect(summary.oracleCandidates[0]?.enabled).toBe(false);

    const l2Dec = decide(
      { ...BASE_POLICY, rules: [{ when: { risk: "L2", event: "pr_merge" }, then: { action: "human" } }] },
      { event: "push", risk: "L2", changedFiles: [], authorAgent: null, authorFamily: null, available: [], reviewState: null },
      glob,
    );
    expect(l2Dec).toEqual(expect.objectContaining({ action: "human", ruleIndex: -1 }));
  });

  it("prioritizes --from over ORCA_PANE_KEY (F2) and compares commit revisions for rename/push/preview relaxation (F1, F7, F8, F9)", async () => {
    const { resolveAuthor, resolvePolicyDiffForRange, resolvePreviewPolicyDiff } = await import("../../src/apps/cli/commands/review-helpers.js");
    const auth = await resolveAuthor(
      {
        orca: {
          listAgents: async () => [{ agent: "claude", paneKey: "p0" }, { agent: "codex", paneKey: "p1" }],
          showTerminal: async () => ({ handle: "t1", status: "running", paneKey: "p1" }),
        },
        env: { ORCA_PANE_KEY: "p0" },
      },
      "t1",
    );
    expect(auth.authorFamily).toBe("openai");
    const unmatchedAuth = await resolveAuthor(
      { orca: { listAgents: async () => [{ agent: "claude", paneKey: "other", state: "working" }], showTerminal: async () => ({ handle: "t2", status: "running", paneKey: "caller" }) }, env: {} },
      "t2",
    );
    expect(unmatchedAuth.authorFamily).toBeNull();
    const envUnmatched = await resolveAuthor({
      orca: { listAgents: async () => [{ agent: "claude", paneKey: "other", state: "working" }], showTerminal: async () => ({ handle: "t", status: "running", paneKey: "caller" }) },
      env: { ORCA_TERMINAL_HANDLE: "t", ORCA_PANE_KEY: "caller" },
    });
    expect(envUnmatched.authorFamily).toBeNull();

    const repo = mkdtempSync(join(tmpdir(), "owlgate-b1-diff-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.name", "t"], { cwd: repo, stdio: "ignore" });
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      const strictYaml = [
        "version: 1",
        "cross_family: { reviewer: prefer_cross, oracle: require_cross }",
        "roles:",
        "  oracle: [{ agent: claude, model: claude-opus-5-5 }]",
        "  reviewer: [{ agent: codex, model: gpt-6.2-astra }]",
        "rules: [{ when: { risk: L2 }, then: { action: human } }, { default: null, then: { action: review } }]",
      ].join("\n");
      writeFileSync(join(repo, ".owlgate", "policy.yaml"), strictYaml, "utf8");
      execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "base"], { cwd: repo, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      execFileSync("git", ["mv", ".owlgate/policy.yaml", ".owlgate/policy.yaml.old"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["commit", "-m", "rename"], { cwd: repo, stdio: "ignore" });
      const renameSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      const renameDiff = resolvePolicyDiffForRange(repo, baseSha, renameSha);
      expect(renameDiff).toBeDefined();
      expect(assessRisk({ changedPaths: [".owlgate/policy.yaml.old"], policyDiff: renameDiff! }, loadBundledL2Rules(repo), glob).tier).toBe("L2");

      writeFileSync(join(repo, ".owlgate", "policy.yaml"), strictYaml.replace("require_cross", "any"), "utf8");
      expect(resolvePolicyDiffForRange(repo, baseSha, baseSha)).toBeUndefined();

      const loaded = loadPolicy(repo);
      expect(loaded.ok).toBe(true);
      if (loaded.ok) {
        const prevDiff = resolvePreviewPolicyDiff(repo, loaded.policy);
        expect(prevDiff).toBeDefined();
        expect(assessRisk({ changedPaths: [".owlgate/policy.yaml"], policyDiff: prevDiff! }, loadBundledL2Rules(repo), glob).tier).toBe("L2");
      }

      writeFileSync(join(repo, ".owlgate", "policy.yaml"), strictYaml.replace("rules: [{ when: { risk: L2 }, then: { action: human } }, { default: null, then: { action: review } }]", "rules: [{ when: { risk: L2 }, then: { action: human } }]"), "utf8");
      const preview = await runCli(["why", "--repo-root", repo], {
        cwd: repo,
        env: {},
        orca: { listInstalledAgents: async () => [], listModels: async () => [], listAgents: async () => [] },
      });
      const summary = String((preview.output.data as Record<string, unknown> | undefined)?.["summary"] ?? "");
      expect(summary).toContain("default rule");
      expect(summary).not.toContain("kernel L2 guard");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});

describe("B2a: Three-layer policy merge, fail-loud, hook safety, and default isolation", () => {
  it("merges default < global < repo with fieldSources, whole-list role replacement, and alias warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-layers-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    mkdirSync(join(repo, ".owlgate"), { recursive: true });
    try {
      expect(resolveGlobalPolicyPath({ XDG_CONFIG_HOME: "/xdg" }, "linux")).toBe("/xdg/owlgate/policy.yaml");
      expect(resolveGlobalPolicyPath({ APPDATA: "C:\\AppData" }, "win32")).toContain("owlgate");

      writeFileSync(
        globalPath,
        "review:\n  max_rounds: 9\ncross_family:\n  reviewer: require_cross\n  oracle: any\n",
        "utf8",
      );
      const globalOnly = loadPolicy(repo, { globalPolicyPath: globalPath });
      expect(globalOnly.ok).toBe(true);
      if (globalOnly.ok) {
        expect(globalOnly.source).toBe("global");
        expect(globalOnly.layers).toEqual({ global: globalPath });
        expect(globalOnly.policy.cross_family).toEqual({ reviewer: "require_cross", oracle: "any" });
        expect(globalOnly.policy.review?.max_rounds).toBe(9);
        expect(globalOnly.fieldSources["cross_family.reviewer"]).toBe("global");
        expect(globalOnly.fieldSources["review.max_rounds"]).toBe("global");
        expect(globalOnly.fieldSources["review.arbitrate_after"]).toBe("default");
      }

      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        [
          "cross_family: { reviewer: prefer_cross }",
          "review: { max_rounds: 4 }",
          "roles:",
          "  oracle: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
        ].join("\n"),
        "utf8",
      );
      const merged = loadPolicy(repo, { globalPolicyPath: globalPath });
      expect(merged.ok).toBe(true);
      if (merged.ok) {
        expect(merged.source).toBe("repo");
        expect(merged.layers.global).toBe(globalPath);
        expect(merged.layers.repo).toBe(join(repo, ".owlgate", "policy.yaml"));
        expect(merged.policy.cross_family).toEqual({ reviewer: "prefer_cross", oracle: "any" });
        expect(merged.policy.review?.max_rounds).toBe(4);
        expect(merged.policy.roles.oracle).toEqual([{ agent: "codex", model: "gpt-6.2-astra", effort: "high" }]);
        expect(merged.fieldSources["cross_family.reviewer"]).toBe("repo");
        expect(merged.fieldSources["cross_family.oracle"]).toBe("global");
        expect(merged.fieldSources["roles.oracle"]).toBe("repo");
        expect(merged.fieldSources["roles.reviewer"]).toBe("default");
      }

      mkdirSync(join(repo, "policy"), { recursive: true });
      writeFileSync(join(repo, "policy", "default.yaml"), "unrelated: [broken\n", "utf8");
      expect(loadPolicy(repo, { globalPolicyPath: globalPath }).ok).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails loud on malformed global file in loadPolicy, but never fail-opens hooks and surfaces global relaxations", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-hook-global-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    mkdirSync(repo, { recursive: true });
    const prevEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/x"], { cwd: repo, stdio: "ignore" });
      writeFileSync(join(repo, "a.ts"), "export const a = 2;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "edit"], { cwd: repo, stdio: "ignore" });

      writeFileSync(globalPath, "review:\n  max_rounds: not_a_num\n", "utf8");
      const badGlobal = loadPolicy(repo, { globalPolicyPath: globalPath });
      expect(badGlobal.ok).toBe(false);
      if (!badGlobal.ok) expect(badGlobal.source).toBe("global");

      const hookRes = resolvePolicyForHook(repo, { globalPolicyPath: globalPath });
      expect(hookRes.passThrough).toBe(false);
      if (!hookRes.passThrough) {
        expect(hookRes.globalWarning?.path).toBe(globalPath);
      }

      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPath;
      const deniedGate = evaluateLocalReviewGate({ repoRoot: repo, event: "push", v1DbPath: ":memory:" });
      expect(deniedGate.decision).toBe("deny");
      expect(deniedGate.notifyBody).toContain(globalPath);

      writeFileSync(globalPath, "enforce: false\n", "utf8");
      const retiredGlobalLoad = loadPolicy(repo, { globalPolicyPath: globalPath });
      expect(retiredGlobalLoad.ok).toBe(false);
      if (!retiredGlobalLoad.ok) {
        expect(retiredGlobalLoad.source).toBe("global");
        expect(retiredGlobalLoad.error).toContain("manually delete");
      }
      const retiredGlobalGate = evaluateLocalReviewGate({ repoRoot: repo, event: "push", v1DbPath: ":memory:" });
      expect(retiredGlobalGate.decision).toBe("deny");
      expect(retiredGlobalGate.notifyBody).toContain(globalPath);
      expect(retiredGlobalGate.notifyBody).toContain("manually delete");
    } finally {
      if (prevEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevEnv;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps policy-overlay.schema.json structurally identical to policy.schema.json minus required", () => {
    const base = JSON.parse(
      readFileSync(join(process.cwd(), "contracts", "schemas", "policy.schema.json"), "utf8"),
    ) as Record<string, unknown>;
    const overlay = JSON.parse(
      readFileSync(join(process.cwd(), "contracts", "schemas", "policy-overlay.schema.json"), "utf8"),
    ) as Record<string, unknown>;
    const stripMeta = (obj: unknown): unknown =>
      JSON.parse(
        JSON.stringify(obj, (k, v) =>
          k === "$id" || k === "title" ? undefined : v,
        ).replaceAll("#/definitions/Overlay", "#/definitions/"),
      );
    const normBase = stripMeta(base) as Record<string, unknown>;
    delete normBase["required"];
    delete (normBase["properties"] as Record<string, Record<string, unknown>>)["roles"]!["required"];
    const normOverlay = stripMeta(overlay) as Record<string, unknown>;
    const defs = normOverlay["definitions"] as Record<string, unknown>;
    normOverlay["definitions"] = Object.fromEntries(
      Object.entries(defs).map(([k, v]) => [k.replace(/^Overlay/, ""), v]),
    );
    expect(normOverlay).toEqual(normBase);
  });

  it("merges partial repo overlays at git commits and detects L2 relaxations across partial overlays", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-commit-overlay-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    mkdirSync(join(repo, ".owlgate"), { recursive: true });
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });
      writeFileSync(join(repo, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repo, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      execFileSync("git", ["checkout", "-b", "feat/relax"], { cwd: repo, stdio: "ignore" });
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  oracle: any\n",
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "partial relax"], { cwd: repo, stdio: "ignore" });
      const relaxSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const resolved = resolvePolicyForRef(repo, relaxSha, { globalPolicyPath: globalPath });
      expect(resolved.ok).toBe(true);
      if (resolved.ok) {
        expect(resolved.policy.cross_family?.oracle).toBe("any");
        expect(resolved.policy.roles.reviewer.length).toBeGreaterThan(0);
      }

      const diff = resolvePolicyDiffForRange(repo, baseSha, relaxSha, undefined, {
        globalPolicyPath: globalPath,
      });
      expect(diff).toBeDefined();
      const reasons = detectPolicyRelaxation(diff!, glob);
      expect(reasons.some((r) => r.includes("cross_family.oracle weakened"))).toBe(true);

      const gate = evaluateLocalReviewGate({
        repoRoot: repo,
        event: "push",
        v1DbPath: ":memory:",
        targetHeadSha: relaxSha,
        targetBaseSha: baseSha,
        env: { OWLGATE_GLOBAL_POLICY_PATH: globalPath },
      });
      expect(gate.decision).toBe("deny");
      expect(gate.reason).toBe("unreviewed_head");

      execFileSync("git", ["checkout", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["checkout", "-b", "feat/strict"], { cwd: repo, stdio: "ignore" });
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  reviewer: require_cross\n",
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "strict"], { cwd: repo, stdio: "ignore" });
      const strictSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      rmSync(join(repo, ".owlgate", "policy.yaml"));
      execFileSync("git", ["add", "-A"], { cwd: repo });
      execFileSync("git", ["commit", "-m", "remove strict"], { cwd: repo, stdio: "ignore" });
      const removedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      const removeDiff = resolvePolicyDiffForRange(repo, strictSha, removedSha, undefined, {
        globalPolicyPath: globalPath,
      });
      expect(removeDiff).toBeDefined();
      expect(
        detectPolicyRelaxation(removeDiff!, glob).some((r) =>
          r.includes("cross_family.reviewer weakened"),
        ),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves project L2 rules, avoids leaking global settings on first repo edit, resolves ref manifest, surfaces check-push global warnings, and returns null for empty env", async () => {
    expect(resolveGlobalPolicyPath({}, "linux")).toBeNull();
    expect(resolveGlobalPolicyPath({}, "win32")).toBeNull();
    expect(resolveGlobalPolicyPath({ HOME: "relative/home" }, "linux")).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), "owlgate-b2-regressions-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    mkdirSync(join(repo, "policy"), { recursive: true });
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });

      writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "example-app" }), "utf8");
      writeFileSync(
        join(repo, "policy", "l2-rules.yaml"),
        "version: 1\npath_globs:\n  - id: L2-CUSTOM\n    pattern: \"secret/**\"\n    reason: \"custom\"\ncommand_patterns: []\nchange_types: []\n",
        "utf8",
      );
      const l2 = loadBundledL2Rules(repo);
      expect(l2.path_globs.some((r) => r.id === "L2-CUSTOM")).toBe(true);

      writeFileSync(globalPath, "review:\n  max_rounds: 9\n", "utf8");
      const setRes = await runCli(
        ["config", "set", "review.timeout_minutes", "25", "--repo-root", repo, "--json"],
        { cwd: repo, env: { OWLGATE_GLOBAL_POLICY_PATH: globalPath } },
      );
      expect(setRes.exitCode).toBe(0);
      const writtenRepo = readFileSync(join(repo, ".owlgate", "policy.yaml"), "utf8");
      expect(writtenRepo).toContain("timeout_minutes: 25");
      expect(writtenRepo).not.toContain("max_rounds: 9");
      writeFileSync(globalPath, "review:\n  max_rounds: 12\n", "utf8");
      const afterGlobalChange = loadPolicy(repo, { globalPolicyPath: globalPath });
      expect(afterGlobalChange.ok).toBe(true);
      if (afterGlobalChange.ok) {
        expect(afterGlobalChange.policy.review?.max_rounds).toBe(12);
        expect(afterGlobalChange.fieldSources["review.max_rounds"]).toBe("global");
        expect(afterGlobalChange.policy.review?.timeout_minutes).toBe(25);
        expect(afterGlobalChange.fieldSources["review.timeout_minutes"]).toBe("repo");
        expect(afterGlobalChange.hashes.global).toMatch(/^[0-9a-f]{64}$/);
        expect(afterGlobalChange.hashes.repo).toMatch(/^[0-9a-f]{64}$/);
      }

      rmSync(join(repo, ".owlgate"), { recursive: true, force: true });
      writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "owlgate" }), "utf8");
      writeFileSync(
        join(repo, "policy", "default.yaml"),
        [
          "version: 1",
          "cross_family: { reviewer: require_cross, oracle: require_cross }",
          "roles:",
          "  oracle: [{ agent: claude, model: claude-opus-5-5, effort: xhigh }]",
          "  reviewer: [{ agent: codex, model: gpt-6.2-astra, effort: high }]",
          "rules:",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
          "  - default:",
          "    then: { action: review }",
          "",
        ].join("\n"),
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "owlgate dev default"], { cwd: repo, stdio: "ignore" });
      const owlgateSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "renamed-pkg" }), "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "rename pkg"], { cwd: repo, stdio: "ignore" });
      const renamedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      const atOld = resolvePolicyForRef(repo, owlgateSha, { globalPolicyPath: join(dir, "missing.yaml") });
      expect(atOld.ok).toBe(true);
      if (atOld.ok) expect(atOld.policy.cross_family?.reviewer).toBe("require_cross");
      const pkgDiff = resolvePolicyDiffForRange(repo, owlgateSha, renamedSha, undefined, {
        globalPolicyPath: join(dir, "missing.yaml"),
      });
      expect(pkgDiff).toBeDefined();
      expect(
        detectPolicyRelaxation(pkgDiff!, glob).some((r) =>
          r.includes("cross_family.reviewer weakened"),
        ),
      ).toBe(true);

      execFileSync("git", ["checkout", "-b", "feat/check-push-warn"], { cwd: repo, stdio: "ignore" });
      writeFileSync(join(repo, "x.ts"), "export const x = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "change"], { cwd: repo, stdio: "ignore" });
      writeFileSync(globalPath, "review:\n  max_rounds: not_a_num\n", "utf8");
      const pushRes = await runCli(["check-push", "--repo-root", repo, "--json"], {
        cwd: repo,
        v1DbPath: ":memory:",
        env: { OWLGATE_GLOBAL_POLICY_PATH: globalPath },
      });
      expect(pushRes.exitCode).toBe(1);
      const detailsWarnings = (pushRes.output.error?.details as { warnings?: string[] } | undefined)?.warnings ?? [];
      expect(detailsWarnings.some((w) => w.includes(globalPath))).toBe(true);
      const pushPlain = await runCli(["check-push", "--repo-root", repo], {
        cwd: repo,
        v1DbPath: ":memory:",
        env: { OWLGATE_GLOBAL_POLICY_PATH: globalPath },
      });
      expect(pushPlain.exitCode).toBe(1);
      expect(pushPlain.plainText ?? "").toContain(globalPath);

      const panelRepo = join(dir, "panel-repo");
      mkdirSync(panelRepo, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: panelRepo, stdio: "ignore" });
      writeFileSync(globalPath, "review:\n  max_rounds: 9\n", "utf8");
      const prevGlobalEnv = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = globalPath;
      try {
        const initLoaded = loadPolicy(panelRepo);
        expect(initLoaded.ok).toBe(true);
        if (initLoaded.ok) {
          const saveRes = saveLocalScopedPolicyPatch({
            scope: "repo",
            repoRoot: panelRepo,
            patch: { review: { rotate_after_rounds: 4 } },
          });
          expect(saveRes.ok).toBe(true);
          const panelWritten = readFileSync(join(panelRepo, ".owlgate", "policy.yaml"), "utf8");
          expect(panelWritten).toContain("rotate_after_rounds: 4");
          expect(panelWritten).not.toContain("max_rounds: 9");
          expect(panelWritten).not.toContain("roles:");
          writeFileSync(globalPath, "review:\n  max_rounds: 12\n", "utf8");
          const afterPanelGlobal = loadPolicy(panelRepo);
          expect(afterPanelGlobal.ok).toBe(true);
          if (afterPanelGlobal.ok) {
            expect(afterPanelGlobal.policy.review?.max_rounds).toBe(12);
            expect(afterPanelGlobal.fieldSources["review.max_rounds"]).toBe("global");
            expect(afterPanelGlobal.policy.review?.rotate_after_rounds).toBe(4);
            expect(afterPanelGlobal.fieldSources["review.rotate_after_rounds"]).toBe("repo");
          }
        }
      } finally {
        if (prevGlobalEnv === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
        else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobalEnv;
      }

      writeFileSync(
        globalPath,
        "rules:\n  - when: { risk: L2, event: manual }\n    then: { action: human }\n  - default:\n    then: { action: review }\n",
        "utf8",
      );
      const restrictedL2 = loadPolicy(panelRepo, { globalPolicyPath: globalPath });
      expect(restrictedL2.ok).toBe(false);
      if (!restrictedL2.ok) expect(restrictedL2.source).toBe("global");

      writeFileSync(
        globalPath,
        "cross_family:\n  reviewer: require_cross\nreview:\n  reviewer_family: any\n",
        "utf8",
      );
      const badGlobal = loadPolicy(panelRepo, { globalPolicyPath: globalPath });
      expect(badGlobal.ok).toBe(false);

      const standaloneBin = join(dir, "standalone-bin", "owlgate.mjs");
      mkdirSync(join(dir, "standalone-bin"), { recursive: true });
      writeFileSync(
        standaloneBin,
        readFileSync(join(process.cwd(), "bin", "owlgate.bundle.mjs")),
      );
      const standaloneOut = execFileSync(
        process.execPath,
        [standaloneBin, "config", "show", "--repo-root", panelRepo, "--json"],
        {
          cwd: dir,
          encoding: "utf8",
          env: { ...process.env, OWLGATE_GLOBAL_POLICY_PATH: join(dir, "no-global.yaml") },
        },
      );
      const standaloneParsed = JSON.parse(standaloneOut) as {
        ok: boolean;
        data?: { source?: string; policy?: { review?: { rotate_after_rounds?: number } } };
      };
      expect(standaloneParsed.ok).toBe(true);
      expect(standaloneParsed.data?.source).toBe("repo");
      expect(standaloneParsed.data?.policy?.review?.rotate_after_rounds).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F1: linked worktrees inherit primary checkout .owlgate/policy.yaml, respect child override, guard owlgate init, handle missing-primary/bare/separate-git-dir, and notify on inherited relaxations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-f1-linked-wt-"));
    try {
      const globalPath = join(dir, "missing-global.yaml");
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const envBase = { OWLGATE_GLOBAL_POLICY_PATH: globalPath, OWLGATE_V1_DB_PATH: dbPath };

      const initGitRepo = (repoDir: string) => {
        mkdirSync(repoDir, { recursive: true });
        execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
        execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
        writeFileSync(join(repoDir, "README.md"), "# init\n", "utf8");
        execFileSync("git", ["add", "."], { cwd: repoDir });
        execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      };

      const primary = join(dir, "primary");
      const child = join(dir, "wt-child");
      initGitRepo(primary);
      execFileSync("git", ["worktree", "add", "-b", "feat/child", child], { cwd: primary, stdio: "ignore" });
      const realPrimary = realpathSync.native(primary);
      const realChild = realpathSync.native(child);
      expect(realpathSync.native(resolvePrimaryRepoRoot(realChild)!)).toBe(realPrimary);
      expect(resolvePrimaryRepoRoot(realPrimary)).toBeNull();

      mkdirSync(join(realPrimary, ".owlgate"), { recursive: true });
      const primaryPolicy = join(realPrimary, ".owlgate", "policy.yaml");
      writeFileSync(primaryPolicy, "cross_family:\n  reviewer: any\nreview:\n  max_rounds: 9\n", "utf8");

      expect(resolveEffectiveRepoPolicyPath(realChild)).toBe(primaryPolicy);
      const loadedChild = loadPolicy(realChild, { globalPolicyPath: globalPath });
      expect(loadedChild.ok).toBe(true);
      if (loadedChild.ok) {
        expect(loadedChild.source).toBe("repo");
        expect(loadedChild.path).toBe(primaryPolicy);
        expect(loadedChild.layers.repo).toBe(primaryPolicy);
        expect(loadedChild.policy.cross_family?.reviewer).toBe("any");
        expect(loadedChild.policy.review?.max_rounds).toBe(9);
        expect(loadedChild.inheritedRepoRelaxations?.length).toBeGreaterThan(0);
        expect(loadedChild.warnings?.some((w) => w.includes(primaryPolicy))).toBe(true);
      }

      const cfgPath = await runCli(["config", "path", "--repo-root", realChild, "--json"], { cwd: realChild, env: envBase });
      expect(cfgPath.exitCode).toBe(0);
      expect(cfgPath.output.data).toEqual({ scope: "repo", path: primaryPolicy, exists: true, repoRoot: realChild });

      const cfgShow = await runCli(["config", "show", "--repo-root", realChild, "--json"], { cwd: realChild, env: envBase });
      expect(cfgShow.exitCode).toBe(0);
      expect(cfgShow.output.data?.["source"]).toBe("repo");
      expect((cfgShow.output.data?.["policy"] as { review?: { max_rounds?: number } })?.review?.max_rounds).toBe(9);

      const statusRes = await runCli(["status", "--repo-root", realChild, "--include-policy", "--json"], { cwd: realChild, env: envBase });
      expect(statusRes.exitCode).toBe(0);
      const expectedPrimaryHash = computePolicyFileHash(primaryPolicy);
      expect(expectedPrimaryHash).toBeTruthy();
      expect((statusRes.output.data?.["policy"] as { hashes?: { repo?: string } })?.hashes?.repo).toBe(expectedPrimaryHash);

      const patched = await applyPolicyPatch({
        scope: "repo",
        repoRoot: realChild,
        env: envBase,
        expectHash: expectedPrimaryHash!,
        patch: { review: { max_rounds: 11 } },
      });
      expect(patched.ok).toBe(true);
      if (patched.ok) {
        expect(patched.path).toBe(primaryPolicy);
        expect(patched.hash).toBe(computePolicyFileHash(primaryPolicy));
      }
      expect(existsSync(join(realChild, ".owlgate", "policy.yaml"))).toBe(false);
      expect(execFileSync("git", ["status", "--porcelain"], { cwd: realPrimary, encoding: "utf8" })).not.toContain("policy.yaml.bak");
      expect(execFileSync("git", ["status", "--porcelain"], { cwd: realChild, encoding: "utf8" })).not.toContain("policy.yaml.bak");
      const reloaded = loadPolicy(realChild, { globalPolicyPath: globalPath });
      expect(reloaded.ok && reloaded.policy.review?.max_rounds).toBe(11);

      const hookRes = resolvePolicyForHook(realChild, { globalPolicyPath: globalPath });
      expect(hookRes.passThrough).toBe(false);
      if (!hookRes.passThrough) {
        expect(hookRes.inheritedRepoRelaxations?.length).toBeGreaterThan(0);
      }

      const brokenGlobal = join(dir, "broken-global.yaml");
      writeFileSync(brokenGlobal, "review:\n  max_rounds: not-a-number\n", "utf8");
      const hookFallback = resolvePolicyForHook(realChild, { globalPolicyPath: brokenGlobal });
      expect(hookFallback.passThrough).toBe(false);
      if (!hookFallback.passThrough) {
        expect(hookFallback.globalWarning).toBeTruthy();
        expect(hookFallback.inheritedRepoRelaxations?.length).toBeGreaterThan(0);
      }

      const gate = evaluateLocalReviewGate({ repoRoot: realChild, event: "push", v1DbPath: dbPath, env: envBase });
      expect(gate.decision).toBe("deny");
      expect(gate.reason).toBe("unreviewed_head");
      expect(gate.notifyTitle).toBeTruthy();
      expect(gate.notifyBody).toContain(primaryPolicy);

      const atRef = resolvePolicyForRef(realChild, "HEAD", { globalPolicyPath: globalPath });
      expect(atRef.ok).toBe(true);
      if (atRef.ok) {
        expect(atRef.policy.cross_family?.reviewer).toBe("prefer_cross");
        expect(atRef.policy.review?.max_rounds).not.toBe(11);
      }

      const childNoPolicy = join(dir, "wt-init-noop");
      execFileSync("git", ["worktree", "add", "-b", "feat/init-noop", childNoPolicy], { cwd: primary, stdio: "ignore" });
      const initNoop = await runCli(["init", "--json"], { cwd: childNoPolicy, env: envBase });
      expect(initNoop.exitCode).toBe(0);
      expect(initNoop.output.data?.["policyCreated"]).toBe(false);
      expect(initNoop.output.data?.["policyPath"]).toBe(primaryPolicy);
      expect(initNoop.output.warnings?.some((w) => w.includes(primaryPolicy))).toBe(true);
      expect(existsSync(join(childNoPolicy, ".owlgate", "policy.yaml"))).toBe(false);

      const primaryClean = join(dir, "primary-clean");
      const childClean = join(dir, "wt-clean");
      initGitRepo(primaryClean);
      execFileSync("git", ["worktree", "add", "-b", "feat/clean", childClean], { cwd: primaryClean, stdio: "ignore" });
      const initClean = await runCli(["init", "--json"], { cwd: childClean, env: envBase });
      expect(initClean.exitCode).toBe(0);
      expect(initClean.output.data?.["policyCreated"]).toBe(true);
      expect(existsSync(join(childClean, ".owlgate", "policy.yaml"))).toBe(true);
      expect(existsSync(join(primaryClean, ".owlgate", "policy.yaml"))).toBe(false);

      mkdirSync(join(realChild, ".owlgate"), { recursive: true });
      const childPolicy = join(realChild, ".owlgate", "policy.yaml");
      writeFileSync(childPolicy, "review:\n  max_rounds: 4\n", "utf8");
      expect(resolveEffectiveRepoPolicyPath(realChild)).toBe(childPolicy);
      const childOwnLoaded = loadPolicy(realChild, { globalPolicyPath: globalPath });
      expect(childOwnLoaded.ok).toBe(true);
      if (childOwnLoaded.ok) {
        expect(childOwnLoaded.path).toBe(childPolicy);
        expect(childOwnLoaded.policy.review?.max_rounds).toBe(4);
        expect(childOwnLoaded.inheritedRepoRelaxations ?? []).toHaveLength(0);
      }
      const patchedChild = await applyPolicyPatch({
        scope: "repo",
        repoRoot: realChild,
        env: envBase,
        patch: { review: { max_rounds: 5 } },
      });
      expect(patchedChild.ok).toBe(true);
      if (patchedChild.ok) expect(patchedChild.path).toBe(childPolicy);
      expect(readFileSync(primaryPolicy, "utf8")).toContain("max_rounds: 11");
      expect(readFileSync(childPolicy, "utf8")).toContain("max_rounds: 5");

      const bareRepo = join(dir, "bare.git");
      execFileSync("git", ["clone", "--bare", primary, bareRepo], { stdio: "ignore" });
      const bareWt = join(dir, "wt-bare");
      execFileSync("git", ["worktree", "add", "-b", "feat/bare", bareWt], { cwd: bareRepo, stdio: "ignore" });
      expect(resolvePrimaryRepoRoot(bareWt)).toBeNull();
      const barePatched = await applyPolicyPatch({
        scope: "repo",
        repoRoot: bareWt,
        env: envBase,
        patch: { review: { max_rounds: 7 } },
      });
      expect(barePatched.ok).toBe(true);
      expect(existsSync(join(bareWt, ".owlgate", "policy.yaml"))).toBe(true);

      const sepRepo = join(dir, "sep-repo");
      const sepGit = join(dir, "sep-gitdir");
      execFileSync("git", ["init", "-b", "main", "--separate-git-dir", sepGit, sepRepo], { stdio: "ignore" });
      expect(resolvePrimaryRepoRoot(sepRepo)).toBeNull();

      const ghostPrimary = join(dir, "ghost-primary");
      const ghostChild = join(dir, "ghost-child");
      mkdirSync(join(ghostChild, ".git-meta"), { recursive: true });
      writeFileSync(join(ghostChild, ".git"), `gitdir: ${join(ghostChild, ".git-meta")}\n`, "utf8");
      writeFileSync(join(ghostChild, ".git-meta", "commondir"), `${join(ghostPrimary, ".git")}\n`, "utf8");
      expect(resolvePrimaryRepoRoot(ghostChild)).toBeNull();
      const ghostPatched = await applyPolicyPatch({
        scope: "repo",
        repoRoot: ghostChild,
        env: envBase,
        patch: { review: { max_rounds: 8 } },
      });
      expect(ghostPatched.ok).toBe(true);
      expect(existsSync(join(ghostChild, ".owlgate", "policy.yaml"))).toBe(true);
      expect(existsSync(join(ghostPrimary, ".owlgate"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F1/F2/F3 (rev-113f247c): clones pre-repo policy with valid global overlay, composes multi-layer gate notices across allow paths, and routes first repo write from linked child to primary", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rev-113f-f123-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const initGitRepo = (repoDir: string) => {
        mkdirSync(repoDir, { recursive: true });
        execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
        execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
        execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
        writeFileSync(join(repoDir, "src.ts"), "export const v = 1;\n", "utf8");
        execFileSync("git", ["add", "."], { cwd: repoDir });
        execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });
      };

      const primaryFirst = join(dir, "primary-first");
      const childA = join(dir, "child-a");
      const childB = join(dir, "child-b");
      const absentGlobal = join(dir, "absent-global.yaml");
      const envAbsent = { OWLGATE_GLOBAL_POLICY_PATH: absentGlobal, OWLGATE_V1_DB_PATH: dbPath };
      initGitRepo(primaryFirst);
      execFileSync("git", ["worktree", "add", "-b", "feat/a", childA], { cwd: primaryFirst, stdio: "ignore" });
      execFileSync("git", ["worktree", "add", "-b", "feat/b", childB], { cwd: primaryFirst, stdio: "ignore" });
      const realPrimaryFirst = realpathSync.native(primaryFirst);
      const realChildA = realpathSync.native(childA);
      const realChildB = realpathSync.native(childB);
      const expectedFirstPath = join(realPrimaryFirst, ".owlgate", "policy.yaml");

      const pathBefore = await runCli(["config", "path", "--repo-root", realChildA, "--json"], { cwd: realChildA, env: envAbsent });
      expect(pathBefore.exitCode).toBe(0);
      expect(pathBefore.output.data).toEqual({ scope: "repo", path: expectedFirstPath, exists: false, repoRoot: realChildA });

      const firstSet = await runCli(
        ["config", "set", "--scope", "repo", "--repo-root", realChildA, "review.max_rounds", "9", "--json"],
        { cwd: realChildA, env: envAbsent },
      );
      expect(firstSet.exitCode).toBe(0);
      expect(firstSet.output.data?.["path"]).toBe(expectedFirstPath);
      expect(existsSync(expectedFirstPath)).toBe(true);
      expect(existsSync(join(realChildA, ".owlgate", "policy.yaml"))).toBe(false);

      const primaryStatus = await runCli(
        ["status", "--repo-root", realPrimaryFirst, "--include-policy", "--json"],
        { cwd: realPrimaryFirst, env: envAbsent },
      );
      expect(primaryStatus.exitCode).toBe(0);
      expect((primaryStatus.output.data?.["policy"] as { hashes?: { repo?: string } })?.hashes?.repo).toBe(
        firstSet.output.data?.["hash"],
      );
      const siblingLoaded = loadPolicy(realChildB, { globalPolicyPath: absentGlobal });
      expect(siblingLoaded.ok && siblingLoaded.policy.review?.max_rounds).toBe(9);

      const nonRelaxGlobal = join(dir, "valid-nonrelax-global.yaml");
      writeFileSync(nonRelaxGlobal, "review:\n  timeout_minutes: 25\n", "utf8");
      writeFileSync(expectedFirstPath, "cross_family:\n  oracle: any\n", "utf8");

      const loadWithValidGlobal = loadPolicy(realChildA, { globalPolicyPath: nonRelaxGlobal });
      expect(loadWithValidGlobal.ok).toBe(true);
      if (loadWithValidGlobal.ok) {
        expect(loadWithValidGlobal.inheritedRepoRelaxations?.length).toBeGreaterThan(0);
      }
      const hookWithValidGlobal = resolvePolicyForHook(realChildA, { globalPolicyPath: nonRelaxGlobal });
      expect(hookWithValidGlobal.passThrough).toBe(false);
      if (!hookWithValidGlobal.passThrough) {
        expect(hookWithValidGlobal.inheritedRepoRelaxations?.length).toBeGreaterThan(0);
      }

      writeFileSync(join(realChildA, "src.ts"), "export const v = 2;\n", "utf8");
      execFileSync("git", ["add", "src.ts"], { cwd: realChildA });
      execFileSync("git", ["commit", "-m", "code change"], { cwd: realChildA, stdio: "ignore" });
      const codeHeadSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: realChildA, encoding: "utf8" }).trim();

      const gateValidGlobal = evaluateLocalReviewGate({
        repoRoot: realChildA,
        event: "push",
        v1DbPath: dbPath,
        env: { OWLGATE_GLOBAL_POLICY_PATH: nonRelaxGlobal, OWLGATE_V1_DB_PATH: dbPath },
      });
      expect(gateValidGlobal.decision).toBe("deny");
      expect(gateValidGlobal.reason).toBe("unreviewed_head");
      expect(gateValidGlobal.notifyBody).toContain(expectedFirstPath);

      writeFileSync(expectedFirstPath, "cross_family:\n  reviewer: any\n", "utf8");
      const loadCfRelax = loadPolicy(realChildA, { globalPolicyPath: nonRelaxGlobal });
      expect(loadCfRelax.ok && (loadCfRelax.inheritedRepoRelaxations?.length ?? 0) > 0).toBe(true);

      writeFileSync(
        expectedFirstPath,
        "rules:\n  - when: { risk: L2 }\n    then: { action: human }\n  - when: { paths: ['src.ts'], only: true }\n    then: { action: skip }\n  - default:\n    then: { action: review }\n",
        "utf8",
      );
      const loadSkipRelax = loadPolicy(realChildA, { globalPolicyPath: nonRelaxGlobal });
      expect(loadSkipRelax.ok && (loadSkipRelax.inheritedRepoRelaxations?.length ?? 0) > 0).toBe(true);

      const brokenGlobal = join(dir, "broken-global.yaml");
      writeFileSync(brokenGlobal, "review:\n  max_rounds: not-a-number\n", "utf8");
      writeFileSync(expectedFirstPath, "cross_family:\n  oracle: any\n", "utf8");
      const envBroken = { OWLGATE_GLOBAL_POLICY_PATH: brokenGlobal, OWLGATE_V1_DB_PATH: dbPath };

      const gateBrokenDeny = evaluateLocalReviewGate({ repoRoot: realChildA, event: "push", v1DbPath: dbPath, env: envBroken });
      expect(gateBrokenDeny.reason).toBe("unreviewed_head");
      expect(gateBrokenDeny.notifyBody).toContain(brokenGlobal);
      expect(gateBrokenDeny.notifyBody).toContain(expectedFirstPath);

      writeFileSync(join(realChildB, "README.md"), "# docs\n", "utf8");
      execFileSync("git", ["add", "README.md"], { cwd: realChildB });
      execFileSync("git", ["commit", "-m", "docs"], { cwd: realChildB, stdio: "ignore" });
      const gateBrokenSkip = evaluateLocalReviewGate({ repoRoot: realChildB, event: "push", v1DbPath: dbPath, env: envBroken });
      expect(gateBrokenSkip.reason).toBe("policy_skip");
      expect(gateBrokenSkip.notifyBody).toContain(brokenGlobal);
      expect(gateBrokenSkip.notifyBody).toContain(expectedFirstPath);

      const relaxGlobal = join(dir, "relax-global.yaml");
      writeFileSync(relaxGlobal, "cross_family:\n  oracle: any\n", "utf8");
      writeFileSync(expectedFirstPath, "cross_family:\n  reviewer: any\n", "utf8");
      const envRelax = { OWLGATE_GLOBAL_POLICY_PATH: relaxGlobal, OWLGATE_V1_DB_PATH: dbPath };

      const gateBothDeny = evaluateLocalReviewGate({ repoRoot: realChildA, event: "push", v1DbPath: dbPath, env: envRelax });
      expect(gateBothDeny.reason).toBe("unreviewed_head");
      expect(gateBothDeny.notifyBody).toContain(relaxGlobal);
      expect(gateBothDeny.notifyBody).toContain(expectedFirstPath);

      const gateBothSkip = evaluateLocalReviewGate({ repoRoot: realChildB, event: "push", v1DbPath: dbPath, env: envRelax });
      expect(gateBothSkip.reason).toBe("policy_skip");
      expect(gateBothSkip.notifyBody).toContain(relaxGlobal);
      expect(gateBothSkip.notifyBody).toContain(expectedFirstPath);

      const store = new SqliteV1Store(dbPath);
      try {
        const nowIso = new Date().toISOString();
        store.upsertCase({
          caseId: "rev-f2-pass",
          role: "reviewer",
          kind: "review",
          repo: "primary-first",
          branch: "feat/a",
          worktreePath: realChildA,
          status: "pass",
          round: 1,
          baseSha: null,
          lastReviewedSha: codeHeadSha,
          planPath: null,
          planHash: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } finally {
        store.close();
      }
      const gateBothReviewed = evaluateLocalReviewGate({ repoRoot: realChildA, event: "push", v1DbPath: dbPath, env: envRelax });
      expect(gateBothReviewed.reason).toBe("head_reviewed");
      expect(gateBothReviewed.notifyBody).toContain(relaxGlobal);
      expect(gateBothReviewed.notifyBody).toContain(expectedFirstPath);

      writeFileSync(expectedFirstPath, "cross_family:\n  oracle: any\n", "utf8");
      const gateBrokenReviewed = evaluateLocalReviewGate({ repoRoot: realChildA, event: "push", v1DbPath: dbPath, env: envBroken });
      expect(gateBrokenReviewed.reason).toBe("head_reviewed");
      expect(gateBrokenReviewed.notifyBody).toContain(brokenGlobal);
      expect(gateBrokenReviewed.notifyBody).toContain(expectedFirstPath);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("merges, sets, unsets, promotes, and detects redundant overrides for oracle.plan_max_rounds", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-oracle-policy-"));
    const globalPath = join(dir, "global.yaml");
    const repo = join(dir, "repo");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
    try {
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };
      const initial = loadPolicy(repo, { env });
      expect(initial.ok).toBe(true);
      if (initial.ok) {
        expect(initial.fieldSources["oracle.plan_max_rounds"]).toBe("default");
        expect(initial.policy.oracle?.plan_max_rounds).toBeUndefined();
      }

      const setRepo = await runCli(["config", "set", "oracle.plan_max_rounds", "3", "--scope", "repo", "--json"], {
        cwd: repo,
        env,
      });
      expect(setRepo.exitCode).toBe(0);

      const loadedRepo = loadPolicy(repo, { env });
      expect(loadedRepo.ok).toBe(true);
      if (loadedRepo.ok) {
        expect(loadedRepo.policy.oracle?.plan_max_rounds).toBe(3);
        expect(loadedRepo.fieldSources["oracle.plan_max_rounds"]).toBe("repo");
      }

      const promoted = await runCli(["config", "promote", "oracle", "--json"], { cwd: repo, env });
      expect(promoted.exitCode).toBe(0);

      const loadedGlobal = loadPolicy(repo, { env });
      expect(loadedGlobal.ok).toBe(true);
      if (loadedGlobal.ok) {
        expect(loadedGlobal.policy.oracle?.plan_max_rounds).toBe(3);
        expect(loadedGlobal.fieldSources["oracle.plan_max_rounds"]).toBe("global");
      }

      await runCli(["config", "set", "oracle.plan_max_rounds", "3", "--scope", "repo", "--json"], {
        cwd: repo,
        env,
      });
      const showEff = await runCli(["config", "show", "--json"], { cwd: repo, env });
      expect(showEff.exitCode).toBe(0);
      expect(showEff.output.data?.["redundantRepoKeys"]).toContain("oracle.plan_max_rounds");

      const patched = await runCli(
        ["config", "set", "--scope", "repo", "--patch", JSON.stringify({ oracle: { plan_max_rounds: 1 } }), "--json"],
        { cwd: repo, env },
      );
      expect(patched.exitCode).toBe(0);
      const afterPatch = loadPolicy(repo, { env });
      expect(afterPatch.ok).toBe(true);
      if (afterPatch.ok) {
        expect(afterPatch.policy.oracle?.plan_max_rounds).toBe(1);
      }

      const unsetRes = await runCli(["config", "unset", "oracle.plan_max_rounds", "--scope", "repo", "--json"], {
        cwd: repo,
        env,
      });
      expect(unsetRes.exitCode).toBe(0);
      const afterUnset = loadPolicy(repo, { env });
      expect(afterUnset.ok).toBe(true);
      if (afterUnset.ok) {
        expect(afterUnset.policy.oracle?.plan_max_rounds).toBe(3);
        expect(afterUnset.fieldSources["oracle.plan_max_rounds"]).toBe("global");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F1 & F2 (rev-6eab46d9): pins review and check-push --stdin to committed policy (incl. current HEAD) and keeps enforcing baseline when inherited primary policy is malformed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rev-6eab-f12-"));
    try {
      const dbPath = join(dir, "owlgate.v1.sqlite");
      const absentGlobal = join(dir, "absent-global.yaml");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: absentGlobal, OWLGATE_V1_DB_PATH: dbPath };

      const primary = join(dir, "primary");
      const child = join(dir, "child");
      mkdirSync(primary, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: primary, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: primary });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: primary });
      writeFileSync(join(primary, "app.ts"), "export const x = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: primary });
      execFileSync("git", ["commit", "-m", "init"], { cwd: primary, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: primary, encoding: "utf8" }).trim();

      execFileSync("git", ["worktree", "add", "-b", "feat/clean", child], { cwd: primary, stdio: "ignore" });
      const realPrimary = realpathSync.native(primary);
      const realChild = realpathSync.native(child);

      writeFileSync(join(realChild, "app.ts"), "export const x = 2;\n", "utf8");
      execFileSync("git", ["add", "app.ts"], { cwd: realChild });
      execFileSync("git", ["commit", "-m", "feat commit 1"], { cwd: realChild, stdio: "ignore" });
      const otherSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: realChild, encoding: "utf8" }).trim();

      writeFileSync(join(realChild, "app.ts"), "export const x = 3;\n", "utf8");
      execFileSync("git", ["add", "app.ts"], { cwd: realChild });
      execFileSync("git", ["commit", "-m", "feat commit 2"], { cwd: realChild, stdio: "ignore" });
      const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: realChild, encoding: "utf8" }).trim();

      mkdirSync(join(realPrimary, ".owlgate"), { recursive: true });
      const primaryPolicy = join(realPrimary, ".owlgate", "policy.yaml");
      writeFileSync(
        primaryPolicy,
        [
          "rules:",
          "  - when: { risk: L2 }",
          "    then: { action: human }",
          "  - when: { paths: ['**/*.ts'], only: true }",
          "    then: { action: skip }",
          "  - default:",
          "    then: { action: review }",
        ].join("\n") + "\n",
        "utf8",
      );

      const forgeStatuses: Array<{ sha: string; state: string; description: string }> = [];
      const fakeForge = {
        kind: "github" as const,
        setCommitStatus: async (input: { sha: string; context: string; state: "pending" | "success" | "failure"; description: string }) => {
          forgeStatuses.push(input);
          return { ok: true };
        },
        getCommitStatus: async () => null,
        requireStatus: async () => ({ configured: false, manualSteps: [] }),
        getPullRequest: async () => null,
      };
      const fakeOrcaNoModels = {
        listInstalledAgents: async () => [],
        listModels: async () => [],
        listAgents: async () => [],
      };
      const revRes = await runCli(["review", "--base", baseSha, "--json"], {
        cwd: realChild,
        env,
        orca: fakeOrcaNoModels,
        forge: fakeForge,
      });
      expect(revRes.exitCode).not.toBe(0);
      expect(revRes.output.error?.code).toBe("NO_AVAILABLE_MODEL");
      expect(forgeStatuses.some((s) => s.state === "success")).toBe(false);

      const pushHeadRes = await runCli(["check-push", "--stdin", "--json"], {
        cwd: realChild,
        env,
        stdinText: `refs/heads/feat/clean ${headSha} refs/heads/feat/clean ${baseSha}\n`,
      });
      expect(pushHeadRes.exitCode).toBe(1);
      expect(pushHeadRes.output.ok).toBe(false);
      expect(pushHeadRes.output.error?.code).toBe("UNREVIEWED_HEAD");

      const pushOtherRes = await runCli(["check-push", "--stdin", "--json"], {
        cwd: realChild,
        env,
        stdinText: `refs/heads/feat/clean ${otherSha} refs/heads/feat/clean ${baseSha}\n`,
      });
      expect(pushOtherRes.exitCode).toBe(1);
      expect(pushOtherRes.output.ok).toBe(false);
      expect(pushOtherRes.output.error?.code).toBe("UNREVIEWED_HEAD");

      const noRefGate = evaluateLocalReviewGate({ repoRoot: realChild, event: "push", v1DbPath: dbPath, env });
      expect(noRefGate.decision).toBe("allow");
      expect(noRefGate.notifyBody).toContain(primaryPolicy);

      writeFileSync(primaryPolicy, "review:\n  max_rounds: not-a-number\n", "utf8");
      const diagLoad = loadPolicy(realChild, { globalPolicyPath: absentGlobal });
      expect(diagLoad.ok).toBe(false);
      if (!diagLoad.ok) {
        expect(diagLoad.path).toBe(primaryPolicy);
        expect(diagLoad.inheritedFromPrimary).toBe(true);
      }
      const cfgShowBad = await runCli(["config", "show", "--repo-root", realChild, "--json"], { cwd: realChild, env });
      expect(cfgShowBad.exitCode).toBe(2);
      expect(cfgShowBad.output.error?.message).toContain(primaryPolicy);

      const hookBadPrimary = resolvePolicyForHook(realChild, { globalPolicyPath: absentGlobal });
      expect(hookBadPrimary.passThrough).toBe(false);
      if (!hookBadPrimary.passThrough) {
        expect(hookBadPrimary.policy.version).toBe(1);
        expect(hookBadPrimary.inheritedRepoWarning?.path).toBe(primaryPolicy);
      }
      const gateBadPrimary = evaluateLocalReviewGate({ repoRoot: realChild, event: "push", v1DbPath: dbPath, env });
      expect(gateBadPrimary.decision).toBe("deny");
      expect(gateBadPrimary.reason).toBe("unreviewed_head");
      expect(gateBadPrimary.notifyBody).toContain(primaryPolicy);

      const brokenGlobal = join(dir, "broken-global.yaml");
      writeFileSync(brokenGlobal, "review:\n  max_rounds: nope\n", "utf8");
      const hookBothBroken = resolvePolicyForHook(realChild, { globalPolicyPath: brokenGlobal });
      expect(hookBothBroken.passThrough).toBe(false);
      if (!hookBothBroken.passThrough) {
        expect(hookBothBroken.policy.version).toBe(1);
        expect(hookBothBroken.globalWarning?.path).toBe(brokenGlobal);
        expect(hookBothBroken.inheritedRepoWarning?.path).toBe(primaryPolicy);
      }
      const gateBothBroken = evaluateLocalReviewGate({
        repoRoot: realChild,
        event: "push",
        v1DbPath: dbPath,
        env: { OWLGATE_GLOBAL_POLICY_PATH: brokenGlobal, OWLGATE_V1_DB_PATH: dbPath },
      });
      expect(gateBothBroken.decision).toBe("deny");
      expect(gateBothBroken.notifyBody).toContain(brokenGlobal);
      expect(gateBothBroken.notifyBody).toContain(primaryPolicy);

      mkdirSync(join(realChild, ".owlgate"), { recursive: true });
      const childPolicy = join(realChild, ".owlgate", "policy.yaml");
      writeFileSync(childPolicy, "review:\n  max_rounds: invalid-child\n", "utf8");
      const hookBadChild = resolvePolicyForHook(realChild, { globalPolicyPath: absentGlobal });
      expect(hookBadChild.passThrough).toBe(true);
      if (hookBadChild.passThrough) {
        expect(hookBadChild.path).toBe(childPolicy);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F3 (rev-a9f7d146): treats bare repo stored at <project>/.git as non-primary so reads, CLI commands, init, and plugin scopes stay in child worktree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-bare-dotgit-"));
    try {
      const seed = join(dir, "seed");
      mkdirSync(seed, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: seed, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: seed });
      execFileSync("git", ["config", "user.name", "T"], { cwd: seed });
      writeFileSync(join(seed, "README.md"), "hi\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: seed });
      execFileSync("git", ["commit", "-m", "init"], { cwd: seed, stdio: "ignore" });

      const bareContainer = join(dir, "bare-project");
      mkdirSync(bareContainer, { recursive: true });
      const bareDotGit = join(bareContainer, ".git");
      execFileSync("git", ["clone", "--bare", seed, bareDotGit], { cwd: dir, stdio: "ignore" });
      const childWt = join(bareContainer, "wt-feature");
      execFileSync("git", ["--git-dir", bareDotGit, "worktree", "add", "-b", "feat/bare-wt", childWt, "main"], {
        cwd: bareContainer,
        stdio: "ignore",
      });

      const realContainer = realpathSync.native(bareContainer);
      const realChild = realpathSync.native(childWt);
      const childPolicy = join(realChild, ".owlgate", "policy.yaml");
      const containerOwlgate = join(realContainer, ".owlgate");
      const globalPath = join(dir, "global.yaml");
      const dbPath = join(dir, "v1.sqlite");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath, OWLGATE_V1_DB_PATH: dbPath };

      expect(resolvePrimaryRepoRoot(realChild)).toBeNull();
      expect(() => resolveRepoRoot(realContainer)).toThrow();
      expect(resolveEffectiveRepoPolicyPath(realChild)).toBe(childPolicy);

      const loadedBefore = loadPolicy(realChild, { globalPolicyPath: globalPath });
      expect(loadedBefore.ok).toBe(true);
      if (loadedBefore.ok) {
        expect(loadedBefore.layers.repo).toBeUndefined();
      }

      const pathRes = await runCli(["config", "path", "--scope", "repo", "--repo-root", realChild, "--json"], {
        cwd: realChild,
        env,
      });
      expect(pathRes.exitCode).toBe(0);
      expect((pathRes.output.data as { path?: string })?.path).toBe(childPolicy);

      const setRes = await runCli(
        ["config", "set", "--scope", "repo", "--repo-root", realChild, "review.max_rounds", "9", "--json"],
        { cwd: realChild, env },
      );
      expect(setRes.exitCode).toBe(0);
      expect((setRes.output.data as { path?: string })?.path).toBe(childPolicy);
      expect(existsSync(childPolicy)).toBe(true);
      expect(existsSync(containerOwlgate)).toBe(false);

      const showRes = await runCli(["config", "show", "--repo-root", realChild, "--json"], { cwd: realChild, env });
      expect(showRes.exitCode).toBe(0);
      expect((showRes.output.data as { layers?: { repo?: string } })?.layers?.repo).toBe(childPolicy);

      const statusRes = await runCli(["status", "--all", "--include-policy", "--repo-root", realChild, "--json"], {
        cwd: realChild,
        env,
      });
      expect(statusRes.exitCode).toBe(0);
      expect((statusRes.output.data as { policy?: { layers?: { repo?: string } } })?.policy?.layers?.repo).toBe(childPolicy);

      const promoteRes = await runCli(
        ["config", "promote", "--repo-root", realChild, "review.max_rounds", "--json"],
        { cwd: realChild, env },
      );
      expect(promoteRes.exitCode).toBe(0);
      expect((promoteRes.output.data as { repoPath?: string })?.repoPath).toBe(childPolicy);
      expect(existsSync(containerOwlgate)).toBe(false);

      const unsetRes = await runCli(
        ["config", "unset", "--scope", "repo", "--repo-root", realChild, "review.max_rounds", "--json"],
        { cwd: realChild, env },
      );
      expect(unsetRes.exitCode).toBe(0);
      expect((unsetRes.output.data as { path?: string })?.path).toBe(childPolicy);

      rmSync(join(realChild, ".owlgate"), { recursive: true, force: true });
      const initRes = await runCli(["init", "--repo-root", realChild, "--json"], {
        cwd: realChild,
        env,
        forge: {
          kind: "github",
          setCommitStatus: async () => ({ ok: true }),
          getCommitStatus: async () => null,
          requireStatus: async () => ({ configured: true, manualSteps: [] }),
          getPullRequest: async () => null,
        },
      });
      expect(initRes.exitCode).toBe(0);
      expect((initRes.output.data as { policyPath?: string })?.policyPath).toBe(childPolicy);
      expect(existsSync(childPolicy)).toBe(true);
      expect(existsSync(containerOwlgate)).toBe(false);

      const pluginSave = saveLocalScopedPolicyPatch({
        scope: "repo",
        repoRoot: realChild,
        patch: { review: { max_rounds: 7 } },
        env,
      });
      expect(pluginSave).toEqual({ ok: true, path: childPolicy, hash: expect.any(String) });
      expect(existsSync(containerOwlgate)).toBe(false);

      const fakeOrca = {
        host: {
          call: async (method: string) => {
            if (method === "workspace.list") {
              return { workspaces: [{ id: "ws-bare-wt", path: realChild, hostId: "local" }] };
            }
            if (method === "project.list") {
              return { projects: [{ id: "p-bare", name: "wt-feature", kind: "git", hostId: "local", path: realChild }] };
            }
            return {};
          },
        },
        panels: { handle: () => {}, post: () => {} },
        hooks: { on: () => {} },
        storage: { get: async () => null, set: async () => {} },
      };
      const snap = await buildV1PanelSnapshot(fakeOrca as never, {
        repoRoot: realChild,
        v1DbPath: dbPath,
      });
      expect(snap.repos.map((r) => r.path)).toEqual([realChild]);
      expect(existsSync(containerOwlgate)).toBe(false);

      const normalChild = join(dir, "seed-wt");
      execFileSync("git", ["worktree", "add", "-b", "feat/normal", normalChild], { cwd: seed, stdio: "ignore" });
      expect(resolvePrimaryRepoRoot(realpathSync.native(normalChild))).toBe(realpathSync.native(seed));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("F2 (rev-a9f7d146): rejects guarded write/unset/promote when child override disappears and primary has identical bytes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-target-guard-"));
    try {
      const primary = join(dir, "app");
      mkdirSync(primary, { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: primary, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: primary });
      execFileSync("git", ["config", "user.name", "T"], { cwd: primary });
      writeFileSync(join(primary, "a.ts"), "export const a = 1;\n", "utf8");
      execFileSync("git", ["add", "."], { cwd: primary });
      execFileSync("git", ["commit", "-m", "init"], { cwd: primary, stdio: "ignore" });

      const child = join(dir, "app-wt");
      execFileSync("git", ["worktree", "add", "-b", "feat/child", child], { cwd: primary, stdio: "ignore" });
      const realPrimary = realpathSync.native(primary);
      const realChild = realpathSync.native(child);
      const primaryPolicy = join(realPrimary, ".owlgate", "policy.yaml");
      const childPolicy = join(realChild, ".owlgate", "policy.yaml");
      const globalPath = join(dir, "global.yaml");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: globalPath };

      const identicalYaml = "version: 1\nreview:\n  max_rounds: 6\n";
      mkdirSync(join(realPrimary, ".owlgate"), { recursive: true });
      mkdirSync(join(realChild, ".owlgate"), { recursive: true });
      writeFileSync(primaryPolicy, identicalYaml, "utf8");
      writeFileSync(childPolicy, identicalYaml, "utf8");
      const sharedHash = computePolicyFileHash(childPolicy)!;
      expect(computePolicyFileHash(primaryPolicy)).toBe(sharedHash);

      rmSync(childPolicy);

      const patchRes = applyPolicyPatch({
        scope: "repo",
        repoRoot: realChild,
        patch: { review: { max_rounds: 12 } },
        expectHash: sharedHash,
        expectPath: childPolicy,
        env,
      });
      expect(patchRes.ok).toBe(false);
      if (!patchRes.ok) expect(patchRes.code).toBe("POLICY_CONFLICT");

      const unsetRes = unsetPolicyKeys({
        scope: "repo",
        repoRoot: realChild,
        keys: ["review.max_rounds"],
        expectHash: sharedHash,
        expectPath: childPolicy,
        env,
      });
      expect(unsetRes.ok).toBe(false);
      if (!unsetRes.ok) expect(unsetRes.code).toBe("POLICY_CONFLICT");

      const promRes = promotePolicyKeys({
        repoRoot: realChild,
        keys: ["review.max_rounds"],
        expectRepoHash: sharedHash,
        expectGlobalHash: "absent",
        expectRepoPath: childPolicy,
        env,
      });
      expect(promRes.ok).toBe(false);
      if (!promRes.ok) expect(promRes.code).toBe("POLICY_CONFLICT");

      const cliSet = await runCli(
        [
          "config", "set", "--scope", "repo", "--repo-root", realChild,
          "--expect-hash", sharedHash, "--expect-path", childPolicy,
          "review.max_rounds", "12", "--json",
        ],
        { cwd: realChild, env },
      );
      expect(cliSet.exitCode).toBe(2);
      expect(cliSet.output.error?.code).toBe("POLICY_CONFLICT");

      const cliUnset = await runCli(
        [
          "config", "unset", "--scope", "repo", "--repo-root", realChild,
          "--expect-hash", sharedHash, "--expect-path", childPolicy,
          "review.max_rounds", "--json",
        ],
        { cwd: realChild, env },
      );
      expect(cliUnset.exitCode).toBe(2);
      expect(cliUnset.output.error?.code).toBe("POLICY_CONFLICT");

      const cliProm = await runCli(
        [
          "config", "promote", "--repo-root", realChild,
          "--expect-repo-hash", sharedHash, "--expect-global-hash", "absent", "--expect-repo-path", childPolicy,
          "review.max_rounds", "--json",
        ],
        { cwd: realChild, env },
      );
      expect(cliProm.exitCode).toBe(2);
      expect(cliProm.output.error?.code).toBe("POLICY_CONFLICT");

      expect(readFileSync(primaryPolicy, "utf8")).toBe(identicalYaml);
      expect(existsSync(globalPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rev-9d6941dc F1: retired review.reviewer_family fails closed across check-push (with/without stdin) and Orca push/PR hooks until migrated", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-retired-gate-"));
    try {
      const repo = join(dir, "repo");
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });
      writeFileSync(join(repo, "app.ts"), "export const a = 1;\n", "utf8");
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\nreview:\n  reviewer_family: require_cross\n",
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "v1.11 policy"], { cwd: repo, stdio: "ignore" });
      const v111Sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      const dbPath = join(dir, "v1.sqlite");
      const env = { OWLGATE_GLOBAL_POLICY_PATH: join(dir, "absent-global.yaml"), OWLGATE_V1_DB_PATH: dbPath };

      const pushNoStdin = await runCli(["check-push", "--json"], { cwd: repo, env, v1DbPath: dbPath });
      expect(pushNoStdin.exitCode).toBe(1);
      expect(pushNoStdin.output.error?.code).toBe("POLICY_CONFIG_ERROR");
      expect(pushNoStdin.output.error?.message).toContain("review.reviewer_family");

      const pushStdin = await runCli(["check-push", "--stdin", "--json"], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stdinText: `refs/heads/main ${v111Sha} refs/heads/main 0000000000000000000000000000000000000000\n`,
      });
      expect(pushStdin.exitCode).toBe(1);
      expect(pushStdin.output.error?.code).toBe("POLICY_CONFIG_ERROR");
      expect(pushStdin.output.error?.message).toContain("cross_family.reviewer");

      const prevGlobal = process.env["OWLGATE_GLOBAL_POLICY_PATH"];
      process.env["OWLGATE_GLOBAL_POLICY_PATH"] = env.OWLGATE_GLOBAL_POLICY_PATH;
      try {
        const pushHook = evaluateToolBeforeHook({ tool: "bash", command: "git push origin main", input: { cwd: repo } }, { repoRoot: repo, v1DbPath: dbPath });
        expect(pushHook?.deny).toContain("review.reviewer_family");
        const prHook = evaluateToolBeforeHook({ tool: "bash", command: "gh pr create --fill", input: { cwd: repo } }, { repoRoot: repo, v1DbPath: dbPath });
        expect(prHook?.deny).toContain("review.reviewer_family");
      } finally {
        if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
        else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
      }

      // Retired `enforce` key (both true and false) must also fail closed across working tree, target-SHA check-push, and tool.before hook
      for (const enforceVal of ["true", "false"]) {
        writeFileSync(
          join(repo, ".owlgate", "policy.yaml"),
          `version: 1\nenforce: ${enforceVal}\ncross_family:\n  reviewer: require_cross\n`,
          "utf8",
        );
        execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: repo });
        execFileSync("git", ["commit", "-m", `retired enforce=${enforceVal}`], { cwd: repo, stdio: "ignore" });
        const retiredEnforceSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

        const loadRetired = loadPolicy(repo, { env });
        expect(loadRetired.ok).toBe(false);
        if (!loadRetired.ok) expect(loadRetired.error).toContain("manually delete");

        const workingPush = await runCli(["check-push", "--json"], { cwd: repo, env, v1DbPath: dbPath });
        expect(workingPush.exitCode).toBe(1);
        expect(workingPush.output.error?.code).toBe("POLICY_CONFIG_ERROR");
        expect(workingPush.output.error?.message).toContain("`enforce`");
        expect(workingPush.output.error?.next_command).toContain("delete");

        const targetPush = await runCli(["check-push", "--stdin", "--json"], {
          cwd: repo,
          env,
          v1DbPath: dbPath,
          stdinText: `refs/heads/main ${retiredEnforceSha} refs/heads/main ${v111Sha}\n`,
        });
        expect(targetPush.exitCode).toBe(1);
        expect(targetPush.output.error?.code).toBe("POLICY_CONFIG_ERROR");
        expect(targetPush.output.error?.message).toContain("`enforce`");

        process.env["OWLGATE_GLOBAL_POLICY_PATH"] = env.OWLGATE_GLOBAL_POLICY_PATH;
        try {
          const hookDeny = evaluateToolBeforeHook({ tool: "bash", command: "git push origin main", input: { cwd: repo } }, { repoRoot: repo, v1DbPath: dbPath });
          expect(hookDeny?.deny).toContain("`enforce`");
        } finally {
          if (prevGlobal === undefined) delete process.env["OWLGATE_GLOBAL_POLICY_PATH"];
          else process.env["OWLGATE_GLOBAL_POLICY_PATH"] = prevGlobal;
        }
      }

      // Migrate to cross_family.reviewer without enforce -> restores normal review gate (unreviewed -> UNREVIEWED_HEAD)
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  reviewer: require_cross\n",
        "utf8",
      );
      execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: repo });
      execFileSync("git", ["commit", "-m", "migrate policy"], { cwd: repo, stdio: "ignore" });
      const migratedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const afterMigrateUnreviewed = await runCli(["check-push", "--stdin", "--json"], {
        cwd: repo,
        env,
        v1DbPath: dbPath,
        stdinText: `refs/heads/main ${migratedSha} refs/heads/main ${v111Sha}\n`,
      });
      expect(afterMigrateUnreviewed.exitCode).toBe(1);
      expect(afterMigrateUnreviewed.output.error?.code).toBe("UNREVIEWED_HEAD");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rev-9d6941dc F2: preserves historical base comparison across migration (strips legacy enforce & reviewer_family on baseSha, flags weakened cross_family as L2, allows equivalent migration)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-v111-diff-"));
    try {
      const repo = join(dir, "repo");
      mkdirSync(join(repo, ".owlgate"), { recursive: true });
      execFileSync("git", ["init", "-b", "main"], { cwd: repo, stdio: "ignore" });
      execFileSync("git", ["config", "user.email", "t@e.com"], { cwd: repo });
      execFileSync("git", ["config", "user.name", "T"], { cwd: repo });
      writeFileSync(join(repo, "app.ts"), "export const v = 1;\n", "utf8");
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\nenforce: true\nreview:\n  reviewer_family: require_cross\n",
        "utf8",
      );
      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "v1.11 base"], { cwd: repo, stdio: "ignore" });
      const baseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
      const env = { OWLGATE_GLOBAL_POLICY_PATH: join(dir, "absent-global.yaml") };
      const l2Rules = loadBundledL2Rules(repo);

      // 1) Working-copy preview: migrating while relaxing cross_family.reviewer (require_cross -> any) must be flagged as L2
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  reviewer: any\n",
        "utf8",
      );
      const loadedWeakWorking = loadPolicy(repo, { env });
      expect(loadedWeakWorking.ok).toBe(true);
      if (loadedWeakWorking.ok) {
        const previewDiff = resolvePreviewPolicyDiff(repo, loadedWeakWorking.policy, { env });
        expect(previewDiff).toBeDefined();
        const risk = assessRisk({ changedPaths: [".owlgate/policy.yaml"], policyDiff: previewDiff! }, l2Rules, glob);
        expect(risk.tier).toBe("L2");
        expect(risk.reasons.some((r) => r.includes("cross_family.reviewer"))).toBe(true);
      }

      // 2) Committed relaxation (reviewer: any) must be flagged as L2 and deny check-push
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  reviewer: any\n",
        "utf8",
      );
      execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: repo });
      execFileSync("git", ["commit", "-m", "migrate with sneaky relaxation"], { cwd: repo, stdio: "ignore" });
      const relaxedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const committedDiff = resolvePolicyDiffForRange(repo, baseSha, relaxedSha, undefined, { env });
      expect(committedDiff).toBeDefined();
      const relaxations = detectPolicyRelaxation(committedDiff!, glob);
      expect(relaxations.some((r) => r.includes("cross_family.reviewer"))).toBe(true);

      const gate = evaluateLocalReviewGate({
        repoRoot: repo,
        event: "push",
        targetHeadSha: relaxedSha,
        targetBaseSha: baseSha,
        v1DbPath: join(dir, "v1.sqlite"),
        env,
      });
      expect(gate.decision).toBe("deny");

      // 3) Equivalent migration (dropping enforce: true and moving review.reviewer_family -> cross_family.reviewer) must NOT trigger false relaxation
      execFileSync("git", ["checkout", "-b", "feat/clean-migrate", baseSha], { cwd: repo, stdio: "ignore" });
      writeFileSync(
        join(repo, ".owlgate", "policy.yaml"),
        "version: 1\ncross_family:\n  reviewer: require_cross\n",
        "utf8",
      );
      execFileSync("git", ["add", ".owlgate/policy.yaml"], { cwd: repo });
      execFileSync("git", ["commit", "-m", "clean equivalent migration"], { cwd: repo, stdio: "ignore" });
      const cleanSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();

      const eqDiff = resolvePolicyDiffForRange(repo, baseSha, cleanSha, undefined, { env });
      expect(eqDiff).toBeDefined();
      expect(detectPolicyRelaxation(eqDiff!, glob)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
