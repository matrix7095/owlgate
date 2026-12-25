import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatStepResultSnippet } from "../../src/apps/plugin/panel/format/status.js";
import { m } from "../../src/apps/plugin/i18n/index.js";
import { buildPairedEnvSnapshot, runRemotePolicyTest } from "../helpers/paired-host.js";
import { testLocalPolicy as runV1PolicyTest } from "../../src/apps/plugin/hosts/local/policy-test.js";
import { type PipelineStepView, type WorktreePipelineView } from "../../src/kernel/pipeline/types.js";
import { type PolicyTestView } from "../../src/apps/plugin/views/policy.js";
import { type V1PanelSnapshot } from "../../src/apps/plugin/views/snapshot.js";
import { formatRiskMatchesCompact, formatRiskMatchesInline } from "../../src/kernel/risk.js";
import { assertDesignSystemInvariants, assertValidOrcaTree } from "./helpers/orca-layout-validator.js";
import { collectText, findNodes, loadPanelCheckScenarios, mountPanel } from "./helpers/panel-harness.js";
import { cloneGitRepoTemplate, createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

let tpl: GitRepoTemplate;
beforeAll(() => {
  tpl = createGitRepoTemplate({ prefix: "owlgate-panel-l2-tpl-" });
});
afterAll(() => {
  tpl?.cleanup();
});

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("Orca panel L2 observability, PolicyTestView risk preservation, and SessionJump omission (ADR-0016)", () => {
  const FIXED_NOW_MS = Date.parse("2026-12-15T10:00:00Z");
  const scenarios = loadPanelCheckScenarios({ nowMs: FIXED_NOW_MS });
  const baseSnap = scenarios["timeline_worktree"]!.requests!["v1.snapshot"] as V1PanelSnapshot;
  const baseEmptySnap = scenarios["timeline_worktree_empty"]!.requests!["v1.snapshot"] as V1PanelSnapshot;

  it("local runV1PolicyTest and remote runRemotePolicyTest preserve L2 risk rules, reasons, and all matched files", async () => {
    const repo = cloneGitRepoTemplate(tpl, { prefix: "owlgate-panel-pt-" });
    try {
      mkdirSync(join(repo, "queries"), { recursive: true });
      writeFileSync(join(repo, "README.md"), "# demo\n", "utf8");
      git(repo, ["add", "."]);
      git(repo, ["commit", "-m", "init"]);

      writeFileSync(join(repo, "queries", "a.sql"), "SELECT 1;\n", "utf8");
      writeFileSync(join(repo, "queries", "b.sql"), "SELECT 2;\n", "utf8");
      const warnPreview = await runV1PolicyTest(repo, {
        availableModels: [{ id: "codex/gpt-6.2-astra", agent: "codex", model: "gpt-6.2-astra", family: "openai" }],
        listWorktreeAgents: async () => [],
        listRateLimits: async () => [],
      });
      expect(warnPreview.ok).toBe(true);
      expect(warnPreview.action).toBe("review");
      expect(warnPreview.risk).toBe("L2");
      expect(warnPreview.reviewBlocking).toBe(false);
      expect(warnPreview.riskRuleIds).toEqual(["L2-PATH-SQL"]);
      expect(warnPreview.matchedFiles).toEqual(["queries/a.sql", "queries/b.sql"]);
      expect(warnPreview.riskWarnings).toHaveLength(1);

      const remotePreview = await runRemotePolicyTest("env:Gcp", "/remote/repo", {
        runRemote: async () => ({
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "policy test",
            protocol_version: 1,
            data: {
              action: "human",
              ruleIndex: 0,
              reason: "Matched rule #0 (risk=L2): L2-PATH-SECRETS: Secret and key files require explicit human handling. (config/.env.production, keys/app.key)",
              risk: "L2",
              reviewBlocking: true,
              riskRuleIds: ["L2-PATH-SECRETS"],
              riskReasons: ["L2-PATH-SECRETS: Secret and key files require explicit human handling. (config/.env.production, keys/app.key)"],
              riskMatches: [
                {
                  id: "L2-PATH-SECRETS",
                  reason: "Secret and key files require explicit human handling.",
                  matchedPaths: ["config/.env.production", "keys/app.key"],
                  reviewMode: "block",
                },
              ],
              matchedFiles: ["config/.env.production", "keys/app.key"],
            },
          },
        }),
      });
      expect(remotePreview.ok).toBe(true);
      expect(remotePreview.action).toBe("human");
      expect(remotePreview.risk).toBe("L2");
      expect(remotePreview.reviewBlocking).toBe(true);
      expect(remotePreview.riskRuleIds).toEqual(["L2-PATH-SECRETS"]);
      expect(remotePreview.matchedFiles).toEqual(["config/.env.production", "keys/app.key"]);
      expect(remotePreview.riskMatches?.[0]?.matchedPaths).toEqual(["config/.env.production", "keys/app.key"]);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("buildPairedEnvSnapshot forwards step.risk from remote CLI and degrades cleanly when omitted by older CLI", async () => {
    const snap = await buildPairedEnvSnapshot("Gcp", {
      hostId: "env:Gcp",
      hosts: [{ hostId: "env:Gcp", label: "Gcp", kind: "environment", reachable: true, stale: false }],
      repoRoot: "/remote/app",
      ops: {
        listRepos: async () => [{ path: "/remote/app", name: "app" }],
        runRemote: async () => ({
          ok: true,
          output: {
            schema_version: 1,
            ok: true,
            command: "status",
            protocol_version: 1,
            data: {
              cliVersion: "4.6.0",
              presence: "online",
              paused: false,
              pipelines: [
                {
                  worktreePath: "/remote/app",
                  repo: "org/app",
                  branch: "feat/sql",
                  updatedAt: "2026-12-15T09:00:00.000Z",
                  state: "pass",
                  totals: { durationMs: 42_000, tokens: 12_000, findings: 0, resolved: 0, open: 0 },
                  steps: [
                    {
                      key: "rev-rmt#1",
                      caseId: "rev-rmt",
                      role: "reviewer",
                      kind: "review",
                      label: "Review R1",
                      round: 1,
                      agent: "codex",
                      model: "gpt-6.2-astra",
                      effort: "high",
                      family: "openai",
                      startedAt: "2026-12-15T08:59:00.000Z",
                      endedAt: "2026-12-15T09:00:00.000Z",
                      durationMs: 60_000,
                      tokens: 12_000,
                      verdict: "pass",
                      conclusion: "PASS",
                      summary: "Looks clean.",
                      trigger: { kind: "manual", ruleIndex: 2, reason: "Matched default rule #2", headSha: "abcdef1" },
                      raised: [],
                      resolved: [],
                      risk: {
                        tier: "L2",
                        reviewBlocking: false,
                        ruleIds: ["L2-PATH-SQL"],
                        reasons: ["L2-PATH-SQL: Raw SQL files can alter schemas or data and require high-risk review. (queries/a.sql, queries/b.sql)"],
                        matchedFiles: ["queries/a.sql", "queries/b.sql"],
                        matches: [
                          {
                            id: "L2-PATH-SQL",
                            reason: "Raw SQL files can alter schemas or data and require high-risk review.",
                            matchedPaths: ["queries/a.sql", "queries/b.sql"],
                            reviewMode: "warn",
                          },
                        ],
                      },
                      sessionId: "sess-1",
                      terminalHandle: null,
                      sessionAlive: false,
                    },
                    {
                      key: "rev-old#1",
                      caseId: "rev-old",
                      role: "reviewer",
                      kind: "review",
                      label: "Review R1",
                      round: 1,
                      agent: null,
                      model: null,
                      effort: null,
                      family: null,
                      startedAt: "2026-12-15T08:00:00.000Z",
                      endedAt: "2026-12-15T08:00:00.000Z",
                      durationMs: null,
                      tokens: null,
                      verdict: "human",
                      conclusion: "HUMAN",
                      summary: null,
                      trigger: { kind: "manual", ruleIndex: 0, reason: "Matched rule #0 (risk=L2)", headSha: "1234567" },
                      raised: [],
                      resolved: [],
                      sessionId: null,
                      terminalHandle: null,
                      sessionAlive: false,
                    },
                  ],
                  findings: [],
                },
              ],
            },
          },
        }),
      },
    });
    expect(snap.pipelines).toHaveLength(1);
    const [newStep, legacyStep] = snap.pipelines[0]!.steps;
    expect(newStep?.risk?.ruleIds).toEqual(["L2-PATH-SQL"]);
    expect(newStep?.risk?.matchedFiles).toEqual(["queries/a.sql", "queries/b.sql"]);
    expect(legacyStep?.risk).toBeUndefined();
    expect(formatStepResultSnippet(legacyStep!, "en")).toBe("Matched rule #0 (risk=L2)");
  });

  it.each(["en", "zh-CN"] as const)(
    "renders instant L2 hard-block rules/files in collapsed & expanded views and omits Resume session when sessionId & terminalHandle are null (%s)",
    async (locale) => {
      const lo = { locale };
      const instantStep: PipelineStepView = {
        key: "rev-l2blk#1",
        caseId: "rev-l2blk",
        role: "reviewer",
        kind: "review",
        label: "Review R1",
        round: 1,
        agent: null,
        model: null,
        effort: null,
        family: null,
        startedAt: "2026-12-15T09:50:00.000Z",
        endedAt: "2026-12-15T09:50:00.000Z",
        durationMs: null,
        tokens: null,
        verdict: "human",
        conclusion: "ESCALATE_HUMAN",
        summary: null,
        trigger: {
          kind: "manual",
          ruleIndex: 0,
          reason: "Matched rule #0 (risk=L2): L2-PATH-SECRETS: Secret and key files require explicit human handling. (config/.env.production, keys/app.key)",
          headSha: "112233445566",
        },
        raised: [],
        resolved: [],
        risk: {
          tier: "L2",
          reviewBlocking: true,
          ruleIds: ["L2-PATH-SECRETS", "L2-BUILTIN-GATE-RELAXATION"],
          reasons: [
            "L2-PATH-SECRETS: Secret and key files require explicit human handling. (config/.env.production, keys/app.key)",
            "gate-relaxation: cross_family.reviewer weakened (require_cross -> any)",
          ],
          matchedFiles: ["config/.env.production", "keys/app.key"],
          matches: [
            {
              id: "L2-PATH-SECRETS",
              reason: "Secret and key files require explicit human handling.",
              matchedPaths: ["config/.env.production", "keys/app.key"],
              reviewMode: "block",
            },
            {
              id: "L2-BUILTIN-GATE-RELAXATION",
              reason: "gate-relaxation: cross_family.reviewer weakened (require_cross -> any)",
              matchedPaths: [],
              reviewMode: "block",
            },
          ],
        },
        sessionId: null,
        terminalHandle: null,
        sessionAlive: false,
      };
      const pipe: WorktreePipelineView = {
        worktreePath: "/repo/ratfish",
        repo: "/repo",
        branch: "feat/secrets-block",
        updatedAt: "2026-12-15T09:50:00.000Z",
        state: "human",
        totals: { durationMs: null, tokens: null, findings: 0, resolved: 0, open: 0 },
        steps: [instantStep],
        findings: [],
      };
      const snap: V1PanelSnapshot = {
        ...baseSnap,
        repoRoot: "/repo/ratfish",
        pipelines: [pipe],
      };
      const h = mountPanel({
        requests: {
          "v1.snapshot": snap,
          "v1.workspaceHost": {
            hostId: snap.hostId,
            workspaceId: "ws-1",
            repoRoot: "/repo/ratfish",
            worktreePath: "/repo/ratfish",
            displayName: "ratfish",
            branch: "feat/secrets-block",
          },
        },
        initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "worktree", activeHost: snap.hostId, followWorkspace: false },
        locale,
      });
      try {
        h.setup();
        await h.flush();
        const collapsed = h.render(`l2-hard-block:collapsed:${locale}`);
        assertValidOrcaTree(collapsed, `l2-hard-block:collapsed:${locale}`);
        assertDesignSystemInvariants(collapsed, `l2-hard-block:collapsed:${locale}`, { locale });
        const cText = collectText(collapsed);
        const blockDetail = formatRiskMatchesInline(instantStep.risk!.matches);
        expect(cText).toContain(m.timeline_next_l2_block({ detail: blockDetail }, lo));
        expect(cText).not.toContain(m.timeline_risk_warn_inline({ detail: blockDetail }, lo));
        expect(cText).not.toContain(m.timeline_risk_warn_inline({ detail: "" }, lo));
        expect(cText).toContain("L2-PATH-SECRETS");
        expect(cText).toContain("L2-BUILTIN-GATE-RELAXATION");
        expect(cText).toContain("config/.env.production");
        expect(cText).toContain("keys/app.key");
        expect(cText).not.toContain(m.timeline_next_review({}, lo));
        expect(formatStepResultSnippet(instantStep, locale)).toBe(formatRiskMatchesCompact(instantStep.risk!.matches));

        const row = findNodes(collapsed, (n) => n.type === "ListItem" && collectText(n).includes("R1"))[0];
        expect(row).toBeDefined();
        h.press(row!);
        await h.flush();

        const expanded = h.render(`l2-hard-block:expanded:${locale}`);
        assertValidOrcaTree(expanded, `l2-hard-block:expanded:${locale}`);
        assertDesignSystemInvariants(expanded, `l2-hard-block:expanded:${locale}`, { locale });
        const eText = collectText(expanded);
        expect(eText).toContain(m.timeline_risk_block_heading({}, lo));
        expect(eText).toContain("L2-PATH-SECRETS");
        expect(eText).toContain("L2-BUILTIN-GATE-RELAXATION");
        expect(eText).toContain("config/.env.production");
        expect(eText).toContain("keys/app.key");
        expect(eText).not.toContain(m.timeline_btn_resume({}, lo));
        expect(eText).not.toContain(m.timeline_btn_open({}, lo));
      } finally {
        h.dispose();
      }
    },
  );

  it.each(["en", "zh-CN"] as const)(
    "renders high-risk review warnings on PASS steps and in empty worktree policy previews (%s)",
    async (locale) => {
      const lo = { locale };
      const warnStep: PipelineStepView = {
        key: "rev-sql#1",
        caseId: "rev-sql",
        role: "reviewer",
        kind: "review",
        label: "Review R1",
        round: 1,
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        startedAt: "2026-12-15T09:50:00.000Z",
        endedAt: "2026-12-15T09:51:00.000Z",
        durationMs: 60_000,
        tokens: 15_000,
        verdict: "pass",
        conclusion: "PASS",
        summary: "Queries and migration verified clean.",
        trigger: { kind: "manual", ruleIndex: 2, reason: "Matched default rule #2", headSha: "99aabbcc" },
        raised: [],
        resolved: [],
        risk: {
          tier: "L2",
          reviewBlocking: false,
          ruleIds: ["L2-PATH-MIGRATIONS", "L2-PATH-SQL"],
          reasons: [
            "L2-PATH-MIGRATIONS: Database migrations require high-risk review and human verification before merge. (db/migrations/001.sql)",
            "L2-PATH-SQL: Raw SQL files can alter schemas or data and require high-risk review. (db/migrations/001.sql, queries/orders.sql)",
          ],
          matchedFiles: ["db/migrations/001.sql", "queries/orders.sql"],
          matches: [
            {
              id: "L2-PATH-MIGRATIONS",
              reason: "Database migrations require high-risk review and human verification before merge.",
              matchedPaths: ["db/migrations/001.sql"],
              reviewMode: "warn",
            },
            {
              id: "L2-PATH-SQL",
              reason: "Raw SQL files can alter schemas or data and require high-risk review.",
              matchedPaths: ["db/migrations/001.sql", "queries/orders.sql"],
              reviewMode: "warn",
            },
          ],
        },
        sessionId: "sess-sql-1",
        terminalHandle: null,
        sessionAlive: false,
      };
      const pipe: WorktreePipelineView = {
        worktreePath: "/repo/ratfish",
        repo: "/repo",
        branch: "feat/orders-sql",
        updatedAt: "2026-12-15T09:51:00.000Z",
        state: "pass",
        totals: { durationMs: 60_000, tokens: 15_000, findings: 0, resolved: 0, open: 0 },
        steps: [warnStep],
        findings: [],
      };
      const h = mountPanel({
        requests: {
          "v1.snapshot": { ...baseSnap, repoRoot: "/repo/ratfish", pipelines: [pipe] },
          "v1.workspaceHost": {
            hostId: baseSnap.hostId,
            workspaceId: "ws-1",
            repoRoot: "/repo/ratfish",
            worktreePath: "/repo/ratfish",
            displayName: "ratfish",
            branch: "feat/orders-sql",
          },
        },
        initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "worktree", activeHost: baseSnap.hostId, followWorkspace: false },
        locale,
      });
      try {
        h.setup();
        await h.flush();
        const collapsed = h.render(`l2-warn:collapsed:${locale}`);
        assertValidOrcaTree(collapsed, `l2-warn:collapsed:${locale}`);
        assertDesignSystemInvariants(collapsed, `l2-warn:collapsed:${locale}`, { locale });
        const cText = collectText(collapsed);
        expect(cText).toContain("L2-PATH-MIGRATIONS");
        expect(cText).toContain("L2-PATH-SQL");
        expect(cText).toContain("queries/orders.sql");

        const row = findNodes(collapsed, (n) => n.type === "ListItem" && collectText(n).includes("R1"))[0];
        expect(row).toBeDefined();
        h.press(row!);
        await h.flush();
        const expanded = h.render(`l2-warn:expanded:${locale}`);
        assertValidOrcaTree(expanded, `l2-warn:expanded:${locale}`);
        assertDesignSystemInvariants(expanded, `l2-warn:expanded:${locale}`, { locale });
        const eText = collectText(expanded);
        expect(eText).toContain(m.timeline_risk_warn_heading({}, lo));
        expect(eText).toContain("db/migrations/001.sql");
        expect(eText).toContain("queries/orders.sql");
        expect(eText).toContain("Queries and migration verified clean.");
        // Real worker session keeps Resume button
        expect(eText).toContain(m.timeline_btn_resume({}, lo));
      } finally {
        h.dispose();
      }

      // Empty worktree preview with warning-only L2 risk
      const preview: PolicyTestView = {
        ok: true,
        action: "review",
        ruleIndex: 2,
        reason: "Matched default rule #2",
        risk: "L2",
        reviewBlocking: false,
        riskRuleIds: ["L2-PATH-SQL"],
        riskReasons: ["L2-PATH-SQL: Raw SQL files can alter schemas or data and require high-risk review. (queries/orders.sql)"],
        riskMatches: [
          {
            id: "L2-PATH-SQL",
            reason: "Raw SQL files can alter schemas or data and require high-risk review.",
            matchedPaths: ["queries/orders.sql"],
            reviewMode: "warn",
          },
        ],
        riskWarnings: [
          {
            id: "L2-PATH-SQL",
            reason: "Raw SQL files can alter schemas or data and require high-risk review.",
            matchedPaths: ["queries/orders.sql"],
            reviewMode: "warn",
          },
        ],
        matchedFiles: ["queries/orders.sql"],
        agent: "codex",
        model: "gpt-6.2-astra",
      };
      const hEmpty = mountPanel({
        requests: {
          "v1.snapshot": { ...baseEmptySnap, pipelines: [] },
          "v1.policyTest": preview,
        },
        initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "worktree", activeHost: baseEmptySnap.hostId, followWorkspace: false },
        locale,
      });
      try {
        hEmpty.setup();
        await hEmpty.flush();
        const emptyTree = hEmpty.render(`l2-preview:${locale}`);
        assertValidOrcaTree(emptyTree, `l2-preview:${locale}`);
        assertDesignSystemInvariants(emptyTree, `l2-preview:${locale}`, { locale });
        const txt = collectText(emptyTree);
        expect(txt).toContain(m.timeline_empty_preview_review_warn({ reviewer: "Codex · gpt-6.2-astra" }, lo));
        expect(txt).toContain("L2-PATH-SQL");
        expect(txt).toContain("queries/orders.sql");
      } finally {
        hEmpty.dispose();
      }
    },
  );

  it.each(["en", "zh-CN"] as const)(
    "renders timeline_next_blockers and collapsed high-risk warning (not L2 block) for warn-only L2 MAX_ROUNDS_REACHED rounds (%s)",
    async (locale) => {
      const lo = { locale };
      const warnRisk = {
        tier: "L2" as const,
        reviewBlocking: false,
        ruleIds: ["L2-PATH-SQL"],
        reasons: ["L2-PATH-SQL: Raw SQL files can alter schemas or data and require high-risk review. (queries/orders.sql)"],
        matchedFiles: ["queries/orders.sql"],
        matches: [
          {
            id: "L2-PATH-SQL",
            reason: "Raw SQL files can alter schemas or data and require high-risk review.",
            matchedPaths: ["queries/orders.sql"],
            reviewMode: "warn" as const,
          },
        ],
      };
      const maxRoundsStep: PipelineStepView = {
        key: "rev-sql-max#6",
        caseId: "rev-sql-max",
        role: "reviewer",
        kind: "review",
        label: "Review R6",
        round: 6,
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        startedAt: "2026-12-15T09:50:00.000Z",
        endedAt: "2026-12-15T09:51:00.000Z",
        durationMs: 60_000,
        tokens: 15_000,
        verdict: "human",
        conclusion: "BLOCK",
        summary: "Blocking SQL defect remains after max rounds.",
        trigger: { kind: "manual", ruleIndex: 2, reason: "Matched default rule #2", headSha: "aa11bb22" },
        raised: [],
        resolved: [],
        risk: warnRisk,
        sessionId: "sess-sql-max",
        terminalHandle: null,
        sessionAlive: false,
      };
      const pipe: WorktreePipelineView = {
        worktreePath: "/repo/ratfish",
        repo: "/repo",
        branch: "feat/sql-max-rounds",
        updatedAt: "2026-12-15T09:51:00.000Z",
        state: "human",
        totals: { durationMs: 60_000, tokens: 15_000, findings: 1, resolved: 0, open: 1 },
        steps: [maxRoundsStep],
        findings: [],
      };
      const h = mountPanel({
        requests: {
          "v1.snapshot": { ...baseSnap, repoRoot: "/repo/ratfish", pipelines: [pipe] },
          "v1.workspaceHost": {
            hostId: baseSnap.hostId,
            workspaceId: "ws-1",
            repoRoot: "/repo/ratfish",
            worktreePath: "/repo/ratfish",
            displayName: "ratfish",
            branch: "feat/sql-max-rounds",
          },
        },
        initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "worktree", activeHost: baseSnap.hostId, followWorkspace: false },
        locale,
      });
      try {
        h.setup();
        await h.flush();
        const detail = formatRiskMatchesInline(warnRisk.matches);
        const collapsed = h.render(`l2-warn-human-max:collapsed:${locale}`);
        assertValidOrcaTree(collapsed, `l2-warn-human-max:collapsed:${locale}`);
        assertDesignSystemInvariants(collapsed, `l2-warn-human-max:collapsed:${locale}`, { locale });
        const cText = collectText(collapsed);
        expect(cText).toContain(m.timeline_next_blockers({}, lo));
        expect(cText).not.toContain(m.timeline_next_l2_block({ detail }, lo));
        expect(cText).not.toContain(m.timeline_next_l2_block({ detail: "" }, lo));
        expect(cText).toContain(m.timeline_risk_warn_inline({ detail }, lo));

        const row = findNodes(collapsed, (n) => n.type === "ListItem" && collectText(n).includes("R6"))[0];
        expect(row).toBeDefined();
        h.press(row!);
        await h.flush();

        const expanded = h.render(`l2-warn-human-max:expanded:${locale}`);
        assertValidOrcaTree(expanded, `l2-warn-human-max:expanded:${locale}`);
        assertDesignSystemInvariants(expanded, `l2-warn-human-max:expanded:${locale}`, { locale });
        const eText = collectText(expanded);
        expect(eText).toContain(m.timeline_next_blockers({}, lo));
        expect(eText).not.toContain(m.timeline_next_l2_block({ detail: "" }, lo));
        expect(eText).toContain(m.timeline_risk_warn_heading({}, lo));
        expect(eText).not.toContain(m.timeline_risk_block_heading({}, lo));
        expect(eText).not.toContain(m.timeline_risk_warn_inline({ detail }, lo));
      } finally {
        h.dispose();
      }
    },
  );

  it.each(["en", "zh-CN"] as const)(
    "avoids duplicate rule IDs on empty-summary warn-only human steps and preserves non-BLOCK/question/invalid escalation copy (%s)",
    async (locale) => {
      const lo = { locale };
      const warnRisk = {
        tier: "L2" as const,
        reviewBlocking: false,
        ruleIds: ["L2-PATH-SQL"],
        reasons: ["L2-PATH-SQL: Raw SQL files can alter schemas or data and require high-risk review. (queries/orders.sql)"],
        matchedFiles: ["queries/orders.sql"],
        matches: [
          {
            id: "L2-PATH-SQL",
            reason: "Raw SQL files can alter schemas or data and require high-risk review.",
            matchedPaths: ["queries/orders.sql"],
            reviewMode: "warn" as const,
          },
        ],
      };
      const baseWarnHuman: PipelineStepView = {
        key: "rev-sql-hum#2",
        caseId: "rev-sql-hum",
        role: "reviewer",
        kind: "review",
        label: "Review R2",
        round: 2,
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "high",
        family: "openai",
        startedAt: "2026-12-15T09:50:00.000Z",
        endedAt: "2026-12-15T09:51:00.000Z",
        durationMs: 60_000,
        tokens: 12_000,
        verdict: "human",
        conclusion: "ESCALATE_HUMAN",
        summary: null,
        trigger: { kind: "manual", ruleIndex: 2, reason: "Matched default rule #2", headSha: "cc33dd44" },
        raised: [],
        resolved: [],
        risk: warnRisk,
        sessionId: "sess-sql-hum",
        terminalHandle: null,
        sessionAlive: false,
      };
      expect(formatStepResultSnippet(baseWarnHuman, locale)).toBe("Matched default rule #2");
      expect(formatStepResultSnippet({ ...baseWarnHuman, trigger: { ...baseWarnHuman.trigger, reason: "" } }, locale)).toBe("");

      const detail = formatRiskMatchesInline(warnRisk.matches);
      const variants: readonly { readonly name: string; readonly step: PipelineStepView; readonly expectedNext: string }[] = [
        { name: "empty-summary", step: baseWarnHuman, expectedNext: m.timeline_next_review({}, lo) },
        {
          name: "reviewer-question",
          step: { ...baseWarnHuman, attention: "reviewer_question" },
          expectedNext: m.timeline_next_question_no_handle({}, lo),
        },
        {
          name: "invalid-conclusion",
          step: { ...baseWarnHuman, attention: "invalid_conclusion" },
          expectedNext: m.timeline_next_invalid({}, lo),
        },
      ];
      for (const variant of variants) {
        const pipe: WorktreePipelineView = {
          worktreePath: "/repo/ratfish",
          repo: "/repo",
          branch: "feat/sql-human",
          updatedAt: "2026-12-15T09:51:00.000Z",
          state: "human",
          totals: { durationMs: 60_000, tokens: 12_000, findings: 0, resolved: 0, open: 0 },
          steps: [variant.step],
          findings: [],
        };
        const h = mountPanel({
          requests: {
            "v1.snapshot": { ...baseSnap, repoRoot: "/repo/ratfish", pipelines: [pipe] },
            "v1.workspaceHost": {
              hostId: baseSnap.hostId,
              workspaceId: "ws-1",
              repoRoot: "/repo/ratfish",
              worktreePath: "/repo/ratfish",
              displayName: "ratfish",
              branch: "feat/sql-human",
            },
          },
          initialStorage: { "panel.locale": locale, panelTab: "timeline", listScope: "worktree", activeHost: baseSnap.hostId, followWorkspace: false },
          locale,
        });
        try {
          h.setup();
          await h.flush();
          const tree = h.render(`l2-warn-human-${variant.name}:${locale}`);
          assertValidOrcaTree(tree, `l2-warn-human-${variant.name}:${locale}`);
          assertDesignSystemInvariants(tree, `l2-warn-human-${variant.name}:${locale}`, { locale });
          const text = collectText(tree);
          expect(text).toContain(variant.expectedNext);
          expect(text).not.toContain(m.timeline_next_l2_block({ detail: "" }, lo));
          expect(text).toContain(m.timeline_risk_warn_inline({ detail }, lo));
          const row = findNodes(tree, (n) => n.type === "ListItem" && collectText(n).includes("R2"))[0];
          expect(row).toBeDefined();
          const rowText = collectText(row!);
          expect(rowText.match(/L2-PATH-SQL/g)).toHaveLength(1);
        } finally {
          h.dispose();
        }
      }
    },
  );
});
