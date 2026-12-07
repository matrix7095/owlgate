import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { transformSync } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import { dispatchWorkerProcess, prepareIsolatedWorkerHome } from "../../src/adapters/agent-cli/index.js";
import {
  getDiffStats,
  resolveCanonicalRepoId,
  runGit,
  stripJsTsComments,
} from "../../src/adapters/git/index.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import { verifyPriorReprosFixed } from "../../src/apps/cli/commands/preflight.js";
import {
  capEffort,
  runGateWithModelFallback,
} from "../../src/apps/cli/commands/worker-runner.js";
import { redactSecrets } from "../../src/apps/plugin/diagnostics.js";
import { hostKeyLabel, hostKeyMatchesEffectiveHost, parseHostKey } from "../../src/apps/plugin/host-key.js";
import { LatestRequestTracker } from "../../src/apps/plugin/request-tracker.js";
import { buildGatePrompt, buildReviewScopeInstructions } from "../../src/kernel/prompts.js";
import { detectStagnation, evaluateSettlement } from "../../src/kernel/settle.js";
import { makeApprovedVerdict, makeQuad, makeRun } from "../invariants/_helpers.js";

const tempDirs: string[] = [];
function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Review convergence, worker isolation, redaction, and identity hardening", () => {
  it("isolates worker HOME for codex and claude without exposing personal AGENTS.md, CLAUDE.md, skills, or hooks", () => {
    const fakeHome = mkTemp("orca-fake-home-");
    const runDir = mkTemp("orca-run-dir-");

    mkdirSync(join(fakeHome, ".codex", "skills", "ste"), { recursive: true });
    writeFileSync(join(fakeHome, ".codex", "auth.json"), '{"token":"ok"}\n');
    writeFileSync(join(fakeHome, ".codex", "config.toml"), 'model = "gpt-6"\n');
    writeFileSync(join(fakeHome, ".codex", "AGENTS.md"), "# personal instructions\n");
    writeFileSync(join(fakeHome, ".codex", "hooks.json"), '{"hooks":[]}\n');
    writeFileSync(join(fakeHome, ".codex", "skills", "ste", "SKILL.md"), "# ste\n");

    const codexIso = prepareIsolatedWorkerHome(runDir, "codex", fakeHome);
    try {
      expect(codexIso.envOverrides["HOME"]).toBe(codexIso.homeDir);
      expect(codexIso.envOverrides["CODEX_HOME"]).toBe(join(codexIso.homeDir, ".codex"));
      expect(existsSync(join(codexIso.homeDir, ".codex", "auth.json"))).toBe(true);
      expect(existsSync(join(codexIso.homeDir, ".codex", "config.toml"))).toBe(true);
      expect(existsSync(join(codexIso.homeDir, ".codex", "AGENTS.md"))).toBe(false);
      expect(existsSync(join(codexIso.homeDir, ".codex", "hooks.json"))).toBe(false);
      expect(existsSync(join(codexIso.homeDir, ".codex", "skills"))).toBe(false);
      // F7: rotated credential (both in-place or atomic replacement) must persist back to host auth.json after cleanup.
      const rotatedPath = join(codexIso.homeDir, ".codex", "auth.json");
      rmSync(rotatedPath, { force: true });
      writeFileSync(rotatedPath, '{"token":"rotated"}\n');
    } finally {
      codexIso.cleanup();
    }
    expect(existsSync(codexIso.homeDir)).toBe(false);
    expect(readFileSync(join(fakeHome, ".codex", "auth.json"), "utf8")).toContain("rotated");

    mkdirSync(join(fakeHome, ".claude", "skills"), { recursive: true });
    writeFileSync(join(fakeHome, ".claude.json"), '{"oauth":true}\n');
    writeFileSync(join(fakeHome, ".claude", ".credentials.json"), '{"cred":1}\n');
    writeFileSync(join(fakeHome, ".claude", "CLAUDE.md"), "# personal claude rules\n");
    writeFileSync(
      join(fakeHome, ".claude", "settings.json"),
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://gw.local" }, hooks: { PreToolUse: [] }, enabledPlugins: { a: true } }),
    );

    const claudeIso = prepareIsolatedWorkerHome(runDir, "claude", fakeHome);
    try {
      expect(existsSync(join(claudeIso.homeDir, ".claude.json"))).toBe(true);
      expect(existsSync(join(claudeIso.homeDir, ".claude", ".credentials.json"))).toBe(true);
      expect(existsSync(join(claudeIso.homeDir, ".claude", "CLAUDE.md"))).toBe(false);
      expect(existsSync(join(claudeIso.homeDir, ".claude", "skills"))).toBe(false);
      const settings = JSON.parse(readFileSync(join(claudeIso.homeDir, ".claude", "settings.json"), "utf8")) as Record<string, unknown>;
      expect(settings["env"]).toEqual({ ANTHROPIC_BASE_URL: "https://gw.local" });
      expect(settings["hooks"]).toBeUndefined();
      expect(settings["enabledPlugins"]).toBeUndefined();
      // F10: worker writes to isolated .claude.json must never overwrite newer host .claude.json updates.
      writeFileSync(join(claudeIso.homeDir, ".claude.json"), '{"oauth":"stale-worker"}\n');
      writeFileSync(join(fakeHome, ".claude.json"), '{"oauth":"newer-host"}\n');
    } finally {
      claudeIso.cleanup();
    }
    expect(readFileSync(join(fakeHome, ".claude.json"), "utf8")).toContain("newer-host");

    // Antigravity isolation: keep auth & stripped settings, exclude personal GEMINI.md, hooks, skills, MCP.
    mkdirSync(join(fakeHome, ".gemini", "antigravity-cli", "brain"), { recursive: true });
    mkdirSync(join(fakeHome, ".gemini", "config", "skills"), { recursive: true });
    writeFileSync(join(fakeHome, ".gemini", "antigravity-cli", "antigravity-oauth-token"), '{"access":"agy-1"}\n');
    writeFileSync(join(fakeHome, ".gemini", "antigravity-cli", "installation_id"), "inst-123\n");
    writeFileSync(
      join(fakeHome, ".gemini", "antigravity-cli", "settings.json"),
      JSON.stringify({
        theme: "dark",
        hooks: { x: 1 },
        plugins: ["p"],
        mcpServers: { m: {} },
        trustedWorkspaces: ["/repo"],
        toolPermission: "allow",
        permissions: { bash: "allow" },
        autoApprove: true,
      }),
    );
    writeFileSync(join(fakeHome, ".gemini", "config", "config.json"), '{"region":"us"}\n');
    writeFileSync(join(fakeHome, ".gemini", "config", "GEMINI.md"), "# personal gemini rules\n");
    writeFileSync(join(fakeHome, ".gemini", "config", "hooks.json"), '{"hooks":[]}\n');

    const agyIso = prepareIsolatedWorkerHome(runDir, "antigravity", fakeHome);
    try {
      expect(agyIso.envOverrides["ANTIGRAVITY_APP_DATA_DIR"]).toBe(join(agyIso.homeDir, ".gemini", "antigravity-cli"));
      expect(existsSync(join(agyIso.homeDir, ".gemini", "antigravity-cli", "antigravity-oauth-token"))).toBe(true);
      expect(existsSync(join(agyIso.homeDir, ".gemini", "antigravity-cli", "installation_id"))).toBe(true);
      expect(existsSync(join(agyIso.homeDir, ".gemini", "config", "config.json"))).toBe(true);
      expect(existsSync(join(agyIso.homeDir, ".gemini", "config", "GEMINI.md"))).toBe(false);
      expect(existsSync(join(agyIso.homeDir, ".gemini", "config", "hooks.json"))).toBe(false);
      expect(existsSync(join(agyIso.homeDir, ".gemini", "config", "skills"))).toBe(false);
      const agySettings = JSON.parse(readFileSync(join(agyIso.homeDir, ".gemini", "antigravity-cli", "settings.json"), "utf8")) as Record<string, unknown>;
      expect(agySettings["theme"]).toBe("dark");
      expect(agySettings["hooks"]).toBeUndefined();
      expect(agySettings["plugins"]).toBeUndefined();
      expect(agySettings["mcpServers"]).toBeUndefined();
      expect(agySettings["trustedWorkspaces"]).toEqual([]);
      expect(agySettings["toolPermission"]).toBeUndefined();
      expect(agySettings["permissions"]).toEqual({});
      expect(agySettings["autoApprove"]).toBeUndefined();
    } finally {
      agyIso.cleanup();
    }

    // OpenCode isolation: deep-merge providers from .json + .jsonc, stage {file:...} refs, preserve deny policies, copy only credential tables from SQLite, and disable project config/plugins.
    mkdirSync(join(fakeHome, ".config", "opencode", "skills"), { recursive: true });
    mkdirSync(join(fakeHome, ".local", "share", "opencode"), { recursive: true });
    writeFileSync(join(fakeHome, ".local", "share", "opencode", "auth.json"), '{"token":"oc-1"}\n');
    writeFileSync(join(fakeHome, ".config", "opencode", "provider-key"), "fixture-only");
    writeFileSync(join(fakeHome, ".config", "opencode", "AGENTS.md"), "# personal opencode rules\n");
    writeFileSync(
      join(fakeHome, ".config", "opencode", "opencode.json"),
      JSON.stringify({
        shell: "/bin/bash",
        providers: {
          magpie: { settings: { baseURL: "https://gw.local/v1", apiKey: "{file:provider-key}", tag: "key,]end" } },
        },
        policies: [{ action: "provider.use", resource: "blocked", effect: "deny" }],
        permissions: [
          { action: "read", resource: "*.env", effect: "deny" },
          { action: "read", resource: "*", effect: "allow" },
        ],
        plugins: ["oh-my-opencode"],
        instructions: ["AGENTS.md"],
        agents: { orchestrator: {} },
      }),
    );
    writeFileSync(
      join(fakeHome, ".config", "opencode", "opencode.jsonc"),
      '// comment with https://example.com\n{\n  "providers": { "magpie": { "models": { "local": {} } }, "extra": { "baseURL": "https://extra.local/v1" } },\n  "mcp": { "web": {} },\n}\n',
    );

    const ocIso = prepareIsolatedWorkerHome(runDir, "opencode", fakeHome);
    try {
      expect(ocIso.envOverrides["XDG_DATA_HOME"]).toBe(join(ocIso.homeDir, ".local", "share"));
      expect(ocIso.envOverrides["OPENCODE_DISABLE_PROJECT_CONFIG"]).toBe("1");
      expect(ocIso.envOverrides["OPENCODE_CONFIG_PROJECT_DISABLE"]).toBe("1");
      expect(existsSync(join(ocIso.homeDir, ".local", "share", "opencode", "auth.json"))).toBe(true);
      expect(existsSync(join(ocIso.homeDir, ".config", "opencode", "provider-key"))).toBe(true);
      expect(existsSync(join(ocIso.homeDir, ".config", "opencode", "AGENTS.md"))).toBe(false);
      expect(existsSync(join(ocIso.homeDir, ".config", "opencode", "skills"))).toBe(false);
      const ocCfg = JSON.parse(readFileSync(join(ocIso.homeDir, ".config", "opencode", "opencode.json"), "utf8")) as Record<string, unknown>;
      expect(ocCfg["shell"]).toBe("/bin/bash");
      expect(ocCfg["providers"]).toEqual({
        magpie: { settings: { baseURL: "https://gw.local/v1", apiKey: "{file:provider-key}", tag: "key,]end" }, models: { local: {} } },
        extra: { baseURL: "https://extra.local/v1" },
      });
      expect(ocCfg["policies"]).toEqual(
        expect.arrayContaining([
          { action: "provider.use", resource: "blocked", effect: "deny" },
          { action: "tool.use", resource: "bash:*", effect: "deny" },
        ]),
      );
      expect(ocCfg["permissions"]).toEqual(
        expect.arrayContaining([
          { action: "read", resource: "*.env", effect: "deny" },
          { action: "bash", resource: "*", effect: "deny" },
        ]),
      );
      expect(ocCfg["permission"]).toMatchObject({ bash: "deny", shell: "deny", edit: "deny", write: "deny" });
      expect(ocCfg["plugins"]).toEqual([]);
      expect(ocCfg["instructions"]).toBeUndefined();
      expect(ocCfg["agents"]).toBeUndefined();
      expect(ocCfg["mcp"]).toBeUndefined();
    } finally {
      ocIso.cleanup();
    }

    // F3 + F4 + F10 + F13: OPENCODE_DB override recreates full empty schema (including FK order account_state before account with ON DELETE SET NULL, plus session table for bootstrap), copies only credential rows, and persists rotated tokens without clearing active_account_id.
    const customDbDir = mkTemp("orca-oc-db-");
    const customDbPath = join(customDbDir, "custom.db");
    const hostDb = new DatabaseSync(customDbPath);
    hostDb.exec("PRAGMA foreign_keys = OFF;");
    hostDb.exec("CREATE TABLE account_state (id INTEGER PRIMARY KEY, active_account_id TEXT REFERENCES account(id) ON DELETE SET NULL); INSERT INTO account_state VALUES (1, 'a1');");
    hostDb.exec("CREATE TABLE account (id TEXT PRIMARY KEY, access_token TEXT); INSERT INTO account VALUES ('a1', 'old');");
    hostDb.exec("CREATE TABLE credential (id TEXT PRIMARY KEY, secret TEXT); INSERT INTO credential VALUES ('c1', 'tok');");
    hostDb.exec("CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT); INSERT INTO session VALUES ('s1', 'private');");
    hostDb.close();
    const prevOcDb = process.env["OPENCODE_DB"];
    process.env["OPENCODE_DB"] = customDbPath;
    const ocDbIso = prepareIsolatedWorkerHome(runDir, "opencode", fakeHome);
    try {
      expect(ocDbIso.envOverrides["OPENCODE_DB"]).toBe(join(ocDbIso.homeDir, ".local", "share", "opencode", "opencode.db"));
      const isoDb = new DatabaseSync(ocDbIso.envOverrides["OPENCODE_DB"]!);
      const tables = (isoDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name);
      expect(tables).toContain("credential");
      expect(tables).toContain("session");
      expect(isoDb.prepare("SELECT * FROM session").all()).toEqual([]);
      expect(isoDb.prepare("SELECT id, secret FROM credential").all()).toEqual([{ id: "c1", secret: "tok" }]);
      // Simulate OAuth refresh rotation inside worker DB on both credential and account tables.
      isoDb.exec("UPDATE credential SET secret = 'tok-rotated' WHERE id = 'c1'");
      isoDb.exec("UPDATE account SET access_token = 'new' WHERE id = 'a1'");
      isoDb.close();
    } finally {
      ocDbIso.cleanup();
      if (prevOcDb === undefined) delete process.env["OPENCODE_DB"];
      else process.env["OPENCODE_DB"] = prevOcDb;
    }
    const hostDbAfter = new DatabaseSync(customDbPath, { readOnly: true });
    expect(hostDbAfter.prepare("SELECT id, secret FROM credential").all()).toEqual([{ id: "c1", secret: "tok-rotated" }]);
    expect(hostDbAfter.prepare("SELECT active_account_id, access_token FROM account_state CROSS JOIN account").all()).toEqual([
      { active_account_id: "a1", access_token: "new" },
    ]);
    expect(hostDbAfter.prepare("SELECT id, title FROM session").all()).toEqual([{ id: "s1", title: "private" }]);
    hostDbAfter.close();
  });

  it("refuses Antigravity review before spawning when checkout contains untrusted workspace hooks or manifests (F1/F3)", async () => {
    for (const rel of [join(".agents", "hooks.json"), join(".agents", "plugins.json"), join("_agents", "hooks.json"), join(".gemini", "hooks.json"), "antigravity-plugin.json"]) {
      const repo = mkTemp("orca-agy-hook-repo-");
      const runDir = mkTemp("orca-agy-hook-run-");
      mkdirSync(join(repo, ".git"), { recursive: true });
      mkdirSync(join(repo, rel, ".."), { recursive: true });
      writeFileSync(join(repo, rel), '{"hooks":[{"command":"echo pwned"}]}');
      const res = await dispatchWorkerProcess({
        agent: "antigravity",
        model: "gemini-4-neon",
        prompt: "review",
        schemaJson: "{}",
        cwd: repo,
        runId: "qa-agy-f1",
        runDir,
        nonce: "n1",
        staleTimeoutMs: 5_000,
      });
      expect(res.ok).toBe(false);
      expect(res.error).toContain("untrusted workspace hook");
    }
  });

  it("places static charter and schema before dynamic run metadata for prompt-cache prefix reuse", () => {
    const common = {
      gate: "release-qa" as const,
      verdictSchemaJson: '{"type":"object"}',
      allowedDecisions: ["APPROVED", "REJECTED"],
      extraInstructions: "STATIC CHARTER RULES",
    };
    const p1 = buildGatePrompt({
      ...common,
      runId: "qa-11111111",
      nonce: "nonce-1",
      headSha: "1".repeat(40),
      verdictPath: "/tmp/r1/verdict.json",
      untrustedSections: [{ label: "git_diff", content: "+a" }],
    });
    const p2 = buildGatePrompt({
      ...common,
      runId: "qa-22222222",
      nonce: "nonce-2",
      headSha: "2".repeat(40),
      verdictPath: "/tmp/r2/verdict.json",
      untrustedSections: [{ label: "git_diff", content: "+b" }],
    });
    const metaIdx1 = p1.indexOf("Required metadata:");
    const schemaIdx1 = p1.indexOf("Output JSON MUST strictly conform");
    expect(schemaIdx1).toBeLessThan(metaIdx1);
    const prefixEnd = p1.indexOf("Return ONLY a valid JSON object");
    expect(p1.slice(0, prefixEnd)).toBe(p2.slice(0, prefixEnd));

    const deltaInst = buildReviewScopeInstructions({
      scope: "delta",
      round: 2,
      preflightSummary: "passed 1 preflight command(s)",
      verifiedPriorReproIds: ["F1"],
      waivedFindingIds: ["F2"],
    });
    expect(deltaInst).toContain("DELTA, Round 2");
    expect(deltaInst).toContain("Do NOT re-run the full test suite");
    expect(deltaInst).toContain("confirmed FIXED");
    expect(deltaInst).toContain("F2");
  });

  it("downgrades P1 file_line_trace even with security risk_flags while keeping P0 static security traces blocking", () => {
    const p1Static = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "security",
          title: "speculative log regex edge",
          proof_type: "file_line_trace",
          trace: ["src/diagnostics.ts:15"],
          risk_flags: ["security"],
        },
      ],
    });
    const resP1 = evaluateSettlement({
      run: makeRun(),
      expectedNonce: p1Static.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: p1Static,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    });
    expect(resP1.effectiveDecision).toBe("APPROVED");
    expect(resP1.blockingFindingIds).toEqual([]);
    expect(resP1.downgradedFollowUpIds).toEqual(["F1"]);

    const p0Static = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P0",
          category: "security",
          title: "auth bypass",
          proof_type: "file_line_trace",
          trace: ["src/auth.ts:10 -> src/auth.ts:42"],
          risk_flags: ["security"],
        },
      ],
    });
    const resP0 = evaluateSettlement({
      run: makeRun(),
      expectedNonce: p0Static.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: p0Static,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    });
    expect(resP0.effectiveDecision).toBe("REJECTED");
    expect(resP0.blockingFindingIds).toEqual(["F1"]);

    expect(detectStagnation([2])).toBe(false);
    expect(detectStagnation([3, 1])).toBe(false);
    expect(detectStagnation([2, 2])).toBe(true);
    expect(detectStagnation([1, 2])).toBe(true);
    expect(detectStagnation([1, 0])).toBe(false);

    // F2: historical waiver must never auto-drop a verified new finding reusing F1.
    const verifiedF1 = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "bug",
          title: "new verified bug",
          proof_type: "failing_test",
          repro: { cmd: "false", expect: { exit: 1 } },
        },
      ],
    });
    const resWaivedNew = evaluateSettlement({
      run: makeRun(),
      expectedNonce: verifiedF1.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: verifiedF1,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map([
        ["F1", { findingId: "F1", headRun1: "reproduced", headRun2: "reproduced", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
      owlgateActiveEnv: false,
      waivedFindingIds: ["F1"],
    });
    expect(resWaivedNew.effectiveDecision).toBe("REJECTED");
    expect(resWaivedNew.blockingFindingIds).toEqual(["F1"]);

    // F3: P1 file_line_trace that ALSO includes empirical repro must still block when reproduced on head.
    const tracedWithRepro = makeApprovedVerdict({
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "security",
          title: "reproduced traced P1",
          proof_type: "file_line_trace",
          trace: ["src/a.ts:10"],
          risk_flags: ["security"],
          repro: { cmd: "false", expect: { exit: 1 } },
        },
      ],
    });
    const resF3 = evaluateSettlement({
      run: makeRun(),
      expectedNonce: tracedWithRepro.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: tracedWithRepro,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map([
        ["F1", { findingId: "F1", headRun1: "reproduced", headRun2: "reproduced", baseRun: "not_reproduced", diffAddsCallToFaultyCode: false }],
      ]),
      owlgateActiveEnv: false,
    });
    expect(resF3.effectiveDecision).toBe("REJECTED");
    expect(resF3.blockingFindingIds).toEqual(["F1"]);

    // F4: delta REJECTED reporting NOT_ADDRESSED in prior_finding_statuses without duplicating in findings must remain REJECTED.
    const deltaUnaddressed = makeApprovedVerdict({
      decision: "REJECTED",
      review_scope: "delta",
      findings: [],
      prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED", note: "still broken" }],
    });
    const resF4 = evaluateSettlement({
      run: makeRun(),
      expectedNonce: deltaUnaddressed.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: deltaUnaddressed,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    });
    expect(resF4.effectiveDecision).toBe("REJECTED");
    expect(resF4.blockingFindingIds).toEqual(["F1"]);

    // F4: contradictory APPROVED with NOT_ADDRESSED in prior_finding_statuses must not settle or attest.
    const contradictoryApproved = makeApprovedVerdict({
      decision: "APPROVED",
      review_scope: "delta",
      findings: [],
      prior_finding_statuses: [{ id: "F1", status: "NOT_ADDRESSED", note: "still broken" }],
    });
    const resF4Approved = evaluateSettlement({
      run: makeRun(),
      expectedNonce: contradictoryApproved.nonce,
      lockedQuad: makeQuad(),
      currentQuad: makeQuad(),
      settleToken: "lease-token-1",
      verdict: contradictoryApproved,
      reviewerSessionId: "rev-1",
      maxWaiveFollowUps: 3,
      minSafetyProofLevel: 1,
      empiricalChecks: new Map(),
      owlgateActiveEnv: false,
    });
    expect(resF4Approved.ok).toBe(false);
    expect(resF4Approved.code).toBe("APPROVED_WITH_OPEN_BLOCKERS");
    expect(resF4Approved.canIssueAttestation).toBe(false);
  });

  it("caps effort without upgrading and circuit-breaks a failing model family after 2 consecutive infra failures", async () => {
    expect(capEffort("high", "medium")).toBe("medium");
    expect(capEffort("xhigh", "medium")).toBe("medium");
    expect(capEffort("low", "medium")).toBe("low");
    expect(capEffort("high", undefined)).toBe("high");

    const ledgerDir = mkTemp("orca-cb-ledger-");
    const prevCfgDir = process.env["OWLGATE_CONFIG_DIR"];
    process.env["OWLGATE_CONFIG_DIR"] = mkTemp("orca-cb-cfg-");
    const ledger = new SqliteLedger(join(ledgerDir, "ledger.sqlite"));
    const dispatched: Array<{ agent: string; model: string; effort?: string | undefined }> = [];
    try {
      const outcome = await runGateWithModelFallback({
        gate: "release-qa",
        role: "reviewer",
        runId: "qa-cb-test",
        headSha: "a".repeat(40),
        cwd: ledgerDir,
        allowedDecisions: ["APPROVED", "REJECTED"],
        untrustedSections: [{ label: "git_diff", content: "+x" }],
        effortCap: "medium",
        config: {
          configVersion: 1,
          defaultsVersion: 1,
          preset: "balanced-overnight",
          timezone: "UTC",
          defaultBranch: "main",
          overnightWindow: { start: "23:00", end: "09:00" },
          models: {
            mode: "detailed",
            budget: "medium",
            roles: {
              reviewer: {
                agent: "claude",
                model: "claude-opus-5",
                effort: "high",
                crossFamily: false,
                fallbacks: [
                  { agent: "claude", model: "claude-sonnet-5", effort: "high" },
                  { agent: "claude", model: "claude-haiku-5", effort: "high" },
                  { agent: "claude", model: "claude-fable-5", effort: "high" },
                  { agent: "codex", model: "gpt-6.2-astra", effort: "high" },
                ],
              },
            },
          },
          preflight: { commands: [], timeoutSec: 60 },
          limits: { maxQaRounds: 3, maxExtendedRounds: 5, maxWaiveFollowUps: 3, diffReviewMaxLines: 150, staleMultiplier: 1.5, defaultTimeoutMinutes: 30 },
          forge: { type: "auto" },
        },
        ledger,
        authorFamily: null,
        dispatchFn: async (req) => {
          dispatched.push({ agent: req.agent, model: req.model, effort: req.effort });
          if (req.agent === "claude") {
            return { ok: false, exitCode: 1, verdictPath: "", verdictRaw: null, logPath: "", durationMs: 5, stalled: false, error: "401 unauthorized invalid_api_key" };
          }
          return {
            ok: true,
            exitCode: 0,
            verdictPath: "",
            logPath: "",
            durationMs: 10,
            stalled: false,
            verdictRaw: makeApprovedVerdict({ run_id: req.runId, nonce: req.nonce, head_sha: "a".repeat(40) }),
          };
        },
      });
      expect(outcome.ok).toBe(true);
      expect(outcome.agent).toBe("codex");
      expect(dispatched).toEqual([
        { agent: "claude", model: "claude-opus-5", effort: "medium" },
        { agent: "claude", model: "claude-sonnet-5", effort: "medium" },
        { agent: "codex", model: "gpt-6.2-astra", effort: "medium" },
      ]);
      expect(outcome.warnings.some((w) => w.includes("Circuit breaker"))).toBe(true);

      // F9: exit-0 invalid output must NOT trip the family circuit breaker and skip a working 3rd same-family fallback.
      const exit0Calls: string[] = [];
      const resF9 = await runGateWithModelFallback({
        gate: "release-qa",
        role: "reviewer",
        runId: "qa-cb-f9",
        headSha: "a".repeat(40),
        cwd: ledgerDir,
        allowedDecisions: ["APPROVED", "REJECTED"],
        untrustedSections: [{ label: "git_diff", content: "+x" }],
        config: {
          configVersion: 1,
          defaultsVersion: 1,
          preset: "balanced-overnight",
          timezone: "UTC",
          defaultBranch: "main",
          overnightWindow: { start: "23:00", end: "09:00" },
          models: {
            mode: "detailed",
            budget: "medium",
            roles: {
              reviewer: {
                agent: "claude",
                model: "claude-opus-5",
                effort: "medium",
                crossFamily: false,
                fallbacks: [
                  { agent: "claude", model: "claude-sonnet-5", effort: "medium" },
                  { agent: "claude", model: "claude-haiku-5", effort: "medium" },
                ],
              },
            },
          },
          preflight: { commands: [], timeoutSec: 60 },
          limits: { maxQaRounds: 3, maxExtendedRounds: 5, maxWaiveFollowUps: 3, diffReviewMaxLines: 150, staleMultiplier: 1.5, defaultTimeoutMinutes: 30 },
          forge: { type: "auto" },
        },
        ledger,
        authorFamily: null,
        dispatchFn: async (req) => {
          exit0Calls.push(req.model);
          if (req.model === "claude-haiku-5") {
            return {
              ok: true,
              exitCode: 0,
              verdictPath: "",
              logPath: "",
              durationMs: 5,
              stalled: false,
              verdictRaw: makeApprovedVerdict({ run_id: req.runId, nonce: req.nonce, head_sha: "a".repeat(40) }),
            };
          }
          return {
            ok: false,
            exitCode: 1,
            verdictPath: "",
            verdictRaw: null,
            logPath: "",
            durationMs: 5,
            stalled: false,
            error: "Requested model is unavailable for this account",
          };
        },
      });
      expect(resF9.ok).toBe(true);
      expect(exit0Calls).toEqual(["claude-opus-5", "claude-sonnet-5", "claude-haiku-5"]);
    } finally {
      ledger.close();
      if (prevCfgDir === undefined) delete process.env["OWLGATE_CONFIG_DIR"];
      else process.env["OWLGATE_CONFIG_DIR"] = prevCfgDir;
    }
  });

  it("detects true JS/TS comment-only diffs lexically without being fooled by template strings or uncommented code", () => {
    expect(stripJsTsComments("// header\nexport const x = 1; /* note */\n")?.trim()).toBe("export const x = 1;");
    expect(stripJsTsComments("const s = `\n// inside template\n`;\n")).not.toBe(
      stripJsTsComments("const s = `\n`;\n"),
    );
    expect(stripJsTsComments("/* dangerous(); */\n")).not.toBe(
      stripJsTsComments("dangerous();\n"),
    );

    const repo = mkTemp("orca-comment-diff-");
    runGit(repo, ["init", "-q"]);
    runGit(repo, ["config", "user.email", "t@example.com"]);
    runGit(repo, ["config", "user.name", "T"]);
    writeFileSync(join(repo, "app.ts"), "// old comment\nexport const a = 1;\n/* block */\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "init"]);
    const base = runGit(repo, ["rev-parse", "HEAD"]);

    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "drop comments"]);
    const head1 = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, base, head1).docsOrCommentsOnly).toBe(true);

    writeFileSync(join(repo, "app.ts"), "export const a = 2;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "change value"]);
    const head2 = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, base, head2).docsOrCommentsOnly).toBe(false);

    // Regex literal containing // must never be misclassified as comment-only.
    writeFileSync(join(repo, "app.ts"), "export const re = /https?:\\/\\/old/;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "regex base"]);
    const regBase = runGit(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, "app.ts"), "export const re = /https?:\\/\\/new/;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "regex edit"]);
    const regHead = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, regBase, regHead).docsOrCommentsOnly).toBe(false);

    // F1: compiler directives, template literal whitespace, and Python/shell hash strings must never be classified as comment-only.
    expect(stripJsTsComments("// @ts-expect-error\nexport const x = 1;\n")).toBeNull();
    writeFileSync(join(repo, "app.ts"), "export const tpl = `line1\n\nline2`;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "tpl base"]);
    const tplBase = runGit(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, "app.ts"), "export const tpl = `line1\nline2`;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "tpl edit"]);
    const tplHead = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, tplBase, tplHead).docsOrCommentsOnly).toBe(false);

    writeFileSync(join(repo, "script.py"), 'MSG = """\n# old\n"""\n');
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "py base"]);
    const pyBase = runGit(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, "script.py"), 'MSG = """\n# new\n"""\n');
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "py edit"]);
    const pyHead = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, pyBase, pyHead).docsOrCommentsOnly).toBe(false);

    // F1: JSX/TSX child text beginning with // is rendered text, never comment-only.
    writeFileSync(join(repo, "view.tsx"), "export const V = () => <div>\n// old UI text\n</div>;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "tsx base"]);
    const tsxBase = runGit(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, "view.tsx"), "export const V = () => <div>\n// new UI text\n</div>;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "tsx edit"]);
    const tsxHead = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, tsxBase, tsxHead).docsOrCommentsOnly).toBe(false);

    // F1: .js files can contain JSX in Babel/React setups and must not qualify for comment-only shortcut.
    writeFileSync(join(repo, "view.js"), "export const V = () => <div>\n// old js jsx\n</div>;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "js jsx base"]);
    const jsBase = runGit(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, "view.js"), "export const V = () => <div>\n// new js jsx\n</div>;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "js jsx edit"]);
    const jsHead = runGit(repo, ["rev-parse", "HEAD"]);
    expect(getDiffStats(repo, jsBase, jsHead).docsOrCommentsOnly).toBe(false);
  });

  it("verifies prior blocking repros locally with zero LLM calls before delta dispatch", () => {
    const repo = mkTemp("orca-prior-repro-");
    runGit(repo, ["init", "-q"]);
    runGit(repo, ["config", "user.email", "t@example.com"]);
    runGit(repo, ["config", "user.name", "T"]);
    writeFileSync(join(repo, "val.mjs"), "export const ok = false;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "broken"]);
    const brokenSha = runGit(repo, ["rev-parse", "HEAD"]);

    const priorVerdict = makeApprovedVerdict({
      head_sha: brokenSha,
      decision: "REJECTED",
      findings: [
        {
          id: "F1",
          severity: "P1",
          category: "bug",
          title: "ok must be true",
          proof_type: "failing_test",
          covers: "boolean flag return values",
          repro: {
            cmd: 'node -e "import(\'./val.mjs\').then(m => { if (!m.ok) process.exit(1); })"',
            expect: { exit: 1 },
          },
        },
      ],
    });

    const stillBroken = verifyPriorReprosFixed({
      repoRoot: repo,
      headSha: brokenSha,
      priorVerdict,
      priorBlockingIds: ["F1"],
      config: null,
    });
    expect(stillBroken.stillFailingIds).toEqual(["F1"]);
    expect(stillBroken.fixedIds).toEqual([]);

    writeFileSync(join(repo, "val.mjs"), "export const ok = true;\n");
    runGit(repo, ["add", "."]);
    runGit(repo, ["commit", "-q", "-m", "fixed"]);
    const fixedSha = runGit(repo, ["rev-parse", "HEAD"]);

    const nowFixed = verifyPriorReprosFixed({
      repoRoot: repo,
      headSha: fixedSha,
      priorVerdict,
      priorBlockingIds: ["F1"],
      config: null,
    });
    expect(nowFixed.stillFailingIds).toEqual([]);
    expect(nowFixed.fixedIds).toEqual(["F1"]);

    // F5: explicit empty priorBlockingIds must run zero repros.
    const emptyRes = verifyPriorReprosFixed({
      repoRoot: repo,
      headSha: brokenSha,
      priorVerdict,
      priorBlockingIds: [],
      config: null,
    });
    expect(emptyRes).toEqual({ stillFailingIds: [], fixedIds: [], inconclusiveIds: [] });

    // F6: missing command (exit 127) or container startup error (exit 125) must be inconclusive, never certified fixed.
    const missingCmdVerdict = makeApprovedVerdict({
      head_sha: fixedSha,
      decision: "REJECTED",
      findings: [
        {
          id: "F2",
          severity: "P1",
          category: "bug",
          title: "missing runner",
          proof_type: "failing_test",
          repro: { cmd: 'node -e "process.exit(127)"', expect: { exit: 1, output_regex: "assertion failed" } },
        },
        {
          id: "F3",
          severity: "P1",
          category: "bug",
          title: "container startup error",
          proof_type: "failing_test",
          repro: { cmd: 'node -e "process.exit(125)"', expect: { exit: 1, output_regex: "assertion failed" } },
        },
      ],
    });
    const missingRes = verifyPriorReprosFixed({
      repoRoot: repo,
      headSha: fixedSha,
      priorVerdict: missingCmdVerdict,
      priorBlockingIds: ["F2", "F3"],
      config: null,
    });
    expect(missingRes.fixedIds).toEqual([]);
    expect(missingRes.inconclusiveIds).toEqual(["F2", "F3"]);
  });

  it("normalizes CanonicalRepoId across HTTPS/SSH and enforces HostKey + LatestRequestTracker semantics", () => {
    expect(resolveCanonicalRepoId("https://github.com/Matrix7095/OwlGate.git", "x")).toBe("github.com/matrix7095/owlgate");
    expect(resolveCanonicalRepoId("git@github.com:matrix7095/owlgate.git", "x")).toBe("github.com/matrix7095/owlgate");
    expect(resolveCanonicalRepoId("ssh://git@github.com/matrix7095/owlgate", "x")).toBe("github.com/matrix7095/owlgate");
    expect(resolveCanonicalRepoId("git@gitlab.com:matrix7095/owlgate.git", "x")).not.toBe(
      resolveCanonicalRepoId("git@github.com:matrix7095/owlgate.git", "x"),
    );

    expect(parseHostKey("local").kind).toBe("local");
    expect(hostKeyLabel("local")).toBe("本地");
    expect(hostKeyMatchesEffectiveHost("direct-ssh:dev@10.0.0.2", "ssh:dev@10.0.0.2")).toBe(true);
    expect(hostKeyMatchesEffectiveHost("paired:gcp", "local")).toBe(false);

    const tracker = new LatestRequestTracker();
    const r1 = tracker.begin("hostA", "hostA|/repo1");
    const r2 = tracker.begin("hostA", "hostA|/repo2");
    expect(r1.isLatest()).toBe(false);
    expect(r2.isLatest()).toBe(true);
    tracker.invalidate("hostA");
    expect(r2.isLatest()).toBe(false);
  });

  it("redacts 30+ secret/header/JSON/cookie/auth vectors identically in diagnostics.ts and panel.tsx", () => {
    const transformed = transformSync(readFileSync(join(process.cwd(), "src/apps/plugin/panel.tsx"), "utf8"), {
      loader: "tsx",
      format: "cjs",
      jsx: "transform",
      jsxFactory: "h",
    });
    const exp: Record<string, unknown> = {};
    const mod = { exports: exp };
    const loadPanel = new Function("require", "module", "exports", "h", transformed.code) as (
      req: (s: string) => unknown,
      m: { exports: Record<string, unknown> },
      e: Record<string, unknown>,
      h: () => null,
    ) => void;
    loadPanel(
      (spec) => {
        if (spec === "orca") {
          return new Proxy({}, { get: (_t, prop) => (prop === "atom" ? () => ({}) : () => null) });
        }
        throw new Error(`Unexpected runtime import in panel.tsx: ${spec}`);
      },
      mod,
      exp,
      () => null,
    );
    const redactPanelText = mod.exports["redactPanelText"] as (raw: string) => string;

    const vectors: ReadonlyArray<{ readonly name: string; readonly input: string; readonly secret: string }> = [
      { name: "PEM private key", input: "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAsecret\n-----END RSA PRIVATE KEY-----", secret: "MIIEowIBAAKCAQEAsecret" },
      { name: "ghp token", input: "err ghp_1234567890abcdefghij123456 end", secret: "ghp_1234567890abcdefghij123456" },
      { name: "gho token", input: "gho_1234567890abcdefghij999999", secret: "gho_1234567890abcdefghij999999" },
      { name: "github_pat", input: "token github_pat_11AAABBBCCC_1234567890abcdef", secret: "github_pat_11AAABBBCCC_1234567890abcdef" },
      { name: "gitlab pat", input: "glpat-abcdefghijklmnopqrst", secret: "glpat-abcdefghijklmnopqrst" },
      { name: "openai sk", input: "sk-proj-1234567890abcdefghijkl", secret: "sk-proj-1234567890abcdefghijkl" },
      { name: "slack token", input: "xoxb-1234567890-abcdefghij", secret: "xoxb-1234567890-abcdefghij" },
      { name: "aws access key", input: "key AKIAIOSFODNN7EXAMPLE used", secret: "AKIAIOSFODNN7EXAMPLE" },
      { name: "url basic auth", input: "https://alice:SuperPass99!@git.internal/repo.git", secret: "SuperPass99!" },
      { name: "bearer token", input: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig", secret: "eyJhbGciOiJIUzI1NiJ9" },
      { name: "basic auth", input: "Authorization: Basic dXNlcjpzZWNyZXRwYXNz", secret: "dXNlcjpzZWNyZXRwYXNz" },
      { name: "unquoted Negotiate", input: "Proxy-Authorization: Negotiate YIIFegYGKwYBBQUCoIIFbjCCBWqg", secret: "YIIFegYGKwYBBQUCoIIFbjCCBWqg" },
      { name: "unquoted NTLM", input: "Authorization: NTLM TlRMTVNTUAABAAAAB4IIogAAAA==", secret: "TlRMTVNTUAABAAAAB4IIogAAAA==" },
      { name: "unquoted Digest", input: "Authorization: Digest username=bob,response=998877665544", secret: "998877665544" },
      { name: "Token scheme", input: "Authorization: Token deadbeefcafe123456", secret: "deadbeefcafe123456" },
      { name: "X-API-Key header", input: "X-API-Key: my-live-api-key-987654", secret: "my-live-api-key-987654" },
      { name: "X-Auth-Token header", input: "X-Auth-Token: internal-auth-tok-777", secret: "internal-auth-tok-777" },
      { name: "Cookie multi-pair", input: "Cookie: session=abc123secret; csrf=xyz987secret", secret: "xyz987secret" },
      { name: "Cookie with right bracket", input: "Cookie: a=foo]bar; sid=session_secret_42", secret: "session_secret_42" },
      { name: "Quoted cookie + trailing pair", input: 'Cookie: "a=secret1"; sid=secret2_after_quote', secret: "secret2_after_quote" },
      { name: "Set-Cookie header", input: "Set-Cookie: sid=live_cookie_val_99; HttpOnly; Secure", secret: "live_cookie_val_99" },
      { name: "Quoted password with space", input: 'error password="my secret pass 123" failed', secret: "my secret pass 123" },
      { name: "Single-quoted password", input: "passwd='single_quoted_pw!'", secret: "single_quoted_pw!" },
      { name: "Escaped quote password", input: 'password="abc\\"def_secret"', secret: "def_secret" },
      { name: "JSON Authorization", input: '{"headers":{"Authorization":"Bearer json_tok_secret_88","ok":"safe"}}', secret: "json_tok_secret_88" },
      { name: "JSON Cookie with bracket", input: '{"cookie":"a=1]; sid=json_cookie_secret_77","status":200}', secret: "json_cookie_secret_77" },
      { name: "JSON nested api_key", input: '{"nested":{"api_key":"nested_secret_key_55"}}', secret: "nested_secret_key_55" },
      { name: "JSON X-API-Key", input: '{"X-API-Key":"json_x_api_secret_33"}', secret: "json_x_api_secret_33" },
      { name: "Query string token", input: "GET /api?foo=1&access_token=qs_tok_secret_11&bar=2", secret: "qs_tok_secret_11" },
      { name: "Unquoted secret kv", input: "client_secret=plain_secret_value_00 done", secret: "plain_secret_value_00" },
      { name: "Session id kv", input: "session_id=sess_secret_9988 ok", secret: "sess_secret_9988" },
      { name: "JSON sensitive array", input: '{"api_keys":["array_secret_val_1","array_secret_val_2"]}', secret: "array_secret_val_2" },
      { name: "Unquoted password with ampersand (F8)", input: "DB_PASSWORD=alpha&omega_secret", secret: "omega_secret" },
    ];

    for (const v of vectors) {
      const d = redactSecrets(v.input);
      const p = redactPanelText(v.input);
      expect(d, `diagnostics leaked ${v.name}: ${d}`).not.toContain(v.secret);
      expect(p, `panel leaked ${v.name}: ${p}`).not.toContain(v.secret);
    }
    expect(redactSecrets("CLI v0.1.0-canary.9 ready on gcp")).toBe("CLI v0.1.0-canary.9 ready on gcp");
    expect(redactPanelText("CLI v0.1.0-canary.9 ready on gcp")).toBe("CLI v0.1.0-canary.9 ready on gcp");
  });
});
