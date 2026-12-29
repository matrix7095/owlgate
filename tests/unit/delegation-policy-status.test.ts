import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { SqliteV1Store } from "../../src/adapters/sqlite/store.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { ActiveDelegationLeaseView } from "../../src/kernel/delegation.js";
import type { DelegationStatusView } from "../../src/usecases/delegation/state.js";
import { makeCaseRecord } from "../../src/usecases/records.js";
import { createGitRepoTemplate } from "../helpers/git-template.js";

it("reports policy failures without losing, renewing or reviving a manual grant", async () => {
  const home = mkdtempSync(join(tmpdir(), "owlgate-policy-status-"));
  const repo = createGitRepoTemplate({ files: { "src.ts": "export const name = 'test';\n" } });
  const policy = join(home, "policy.yaml"), options = join(home, "options.yaml"), v1DbPath = join(home, "ledger.sqlite");
  const env = { HOME: home, OWLGATE_GLOBAL_POLICY_PATH: policy, OWLGATE_STATE_DIR: home, OWLGATE_V1_DB_PATH: v1DbPath };
  const cli = (...args: string[]) => runCli([...args, "--json"], { cwd: repo.dir, env, v1DbPath });
  const valid = "delegation:\n  enabled: true\n", malformed = "delegation: [\n";
  const store = new SqliteV1Store(v1DbPath);
  try {
    writeFileSync(policy, valid);
    writeFileSync(options, "affected_paths: [src.ts]\noptions: [{id: a}, {id: b}]\n");
    const global = (await cli("presence", "delegate", "--global", "--for", "1h")).output.data?.["lease"];
    expect(global).toMatchObject({ scopeType: "global" });
    const grant = await cli("presence", "delegate", "--repo", "--for", "2h");
    expect(grant.exitCode).toBe(0);
    const lease = grant.output.data?.["lease"] as ActiveDelegationLeaseView;
    const caseId = "dec-history";
    store.upsertCase(makeCaseRecord({
      caseId, kind: "decide", role: "oracle", repo: "local/app", branch: "main", worktreePath: repo.dir, status: "decided", round: 1,
    }));
    store.upsertDelegationDecision({
      caseId, leaseId: lease.leaseId, route: "lease", optionId: "a", confidence: "high", rationale: "Reversible",
      compensationJson: null, reviewStatus: "pending", reviewedAt: null, createdAt: lease.grantedAt,
    });

    const check = async (expected: Partial<DelegationStatusView>, policyOk: boolean) => {
      const state = { ...expected, pendingDecisions: [{ caseId }], recentDecisions: [{ caseId }] };
      expect(await cli("presence", "status")).toMatchObject({ exitCode: 0, output: { ok: true, data: state } });
      for (const details of [false, true]) {
        const status = await cli("status", "--all", ...(details ? ["--include-policy"] : []));
        expect(status).toMatchObject({ exitCode: 0, output: { ok: true, data: { presence: expected.presence, delegation: state } } });
        if (details) expect(status.output.data?.["policy"]).toMatchObject(policyOk ? { ok: true } : { ok: false, error: expect.any(String) });
        else expect(status.output.data).not.toHaveProperty("policy");
      }
    };
    const available = { presence: "resting", route: "lease", enabled: true, allowOracleDecide: true, activeLease: lease } as const;
    const blocked = { presence: "online", route: "pep_blocked", enabled: false, allowOracleDecide: false, activeLease: lease } as const;
    await check(available, true);
    for (const invalid of [malformed, "delegation:\n  max_decisions_per_lease: 5\n"]) {
      writeFileSync(policy, invalid);
      const errorCode = "POLICY_CONFIG_ERROR";
      expect(await cli("oracle", "decide", options)).toMatchObject({ exitCode: 2, output: { error: { code: errorCode } } });
      await check({ ...blocked, reasonCode: "pep_blocked", reasonParams: { errorCode }, reason: expect.stringContaining("owlgate config show") }, false);
    }
    writeFileSync(policy, "delegation:\n  enabled: false\n");
    await check({ ...blocked, reasonCode: "disabled_in_repo" }, true);
    expect(await cli("oracle", "decide", options)).toMatchObject({ exitCode: 3, output: { data: { result: "ESCALATE_HUMAN", blockedBy: "disabled" } } });

    writeFileSync(policy, valid);
    await check(available, true);
    expect(store.getActiveDelegationLease(lease.expiresAt, lease.repo)).toBeNull();
    writeFileSync(policy, malformed);
    expect(await cli("presence", "revoke", "--repo")).toMatchObject({
      exitCode: 0, output: { data: { ...blocked, revoked: 1, activeLease: global } },
    });
    writeFileSync(policy, valid);
    expect((await cli("presence", "status")).output.data).toMatchObject({ ...available, activeLease: global });
    writeFileSync(policy, malformed);
    expect((await cli("presence", "revoke")).output.data).toMatchObject({ revoked: 1, activeLease: null });
    writeFileSync(policy, valid);
    await check({ presence: "online", route: "default_online", allowOracleDecide: false, activeLease: null }, true);
  } finally {
    store.close();
    repo.cleanup();
    rmSync(home, { recursive: true, force: true });
  }
});
