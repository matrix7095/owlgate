import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { NodeHmacSigner } from "../../src/adapters/crypto/hmac.js";
import { decodeFrame, encodeFrame } from "../../src/adapters/frame/codec.js";
import { runGit } from "../../src/adapters/git/index.js";
import { SqliteLedger } from "../../src/adapters/sqlite/ledger.js";
import {
  issueAttestation,
  verifyAttestation,
} from "../../src/kernel/attestation.js";
import type { Attestation } from "../../src/contracts/index.js";

describe("Integration: real Git bare repo attestation tag & SQLite WAL concurrency", () => {
  it("pushes signed annotated attestation tag to a real bare repo and verifies it end-to-end", () => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-git-e2e-"));
    try {
      const bare = join(root, "remote.git");
      const work = join(root, "work");
      execFileSync("git", ["init", "--bare", bare]);
      execFileSync("git", ["clone", bare, work]);
      runGit(work, ["config", "user.email", "test@owlgate.dev"]);
      runGit(work, ["config", "user.name", "owlgate-test"]);
      runGit(work, ["checkout", "-b", "main"]);

      writeFileSync(join(work, "hello.txt"), "v1\n", "utf8");
      runGit(work, ["add", "hello.txt"]);
      runGit(work, ["commit", "-m", "chore: initial commit"]);

      const baseSha = runGit(work, ["rev-parse", "HEAD"]);
      writeFileSync(join(work, "hello.txt"), "v2\n", "utf8");
      runGit(work, ["add", "hello.txt"]);
      runGit(work, ["commit", "-m", "feat: update hello"]);

      const headSha = runGit(work, ["rev-parse", "HEAD"]);
      const treeSha = runGit(work, ["rev-parse", "HEAD^{tree}"]);
      const diffOut = execFileSync("git", ["diff", baseSha, headSha], { cwd: work, encoding: "utf8" });
      const patchIdLine = execFileSync("git", ["patch-id", "--stable"], {
        cwd: work,
        input: diffOut,
        encoding: "utf8",
      }).trim();
      const patchId = patchIdLine.split(/\s+/)[0]!;

      const signer = new NodeHmacSigner();
      const issued = issueAttestation(
        {
          source: "settled",
          repo: "matrix7095/owlgate",
          head_sha: headSha,
          tree_sha: treeSha,
          patch_id: patchId,
          base_sha: baseSha,
          verdict: "APPROVED",
          run_id: "run-e2e-1",
          ledger_seq: 1,
          issued_at: "2026-12-06T00:00:00Z",
          settledRunApproved: true,
        },
        "repo-signing-key-e2e",
        signer,
      );
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;

      const shortTag = issued.tagName.replace(/^refs\/tags\//, "");
      runGit(work, ["tag", "-a", shortTag, headSha, "-m", JSON.stringify(issued.attestation)]);
      runGit(work, ["push", "origin", "main", issued.tagName]);

      const tagTargetSha = runGit(bare, ["rev-parse", `${issued.tagName}^{commit}`]);
      const tagMessage = runGit(bare, ["for-each-ref", "--format=%(contents)", issued.tagName]);
      const parsed = JSON.parse(tagMessage) as Attestation;

      const verified = verifyAttestation(
        {
          tagName: issued.tagName,
          tagTargetSha,
          expectedSha: headSha,
          attestation: parsed,
          keys: ["repo-signing-key-e2e"],
        },
        signer,
      );
      expect(verified).toEqual({ ok: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("handles concurrent WAL writes from two SqliteLedger handles cleanly", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-wal-"));
    const dbPath = join(dir, "ledger.v1.sqlite");
    try {
      const a = new SqliteLedger(dbPath);
      const b = new SqliteLedger(dbPath);
      try {
        a.appendEvent({
          run_id: "r-concurrent",
          at: "2026-12-06T00:00:00Z",
          phase: "running",
          kind: "run_created",
          decision: "",
          reason: "init",
          evidence_ref: "",
          result: "ok",
          rollback_plan: "",
          payload: {
            repo: "matrix7095/owlgate",
            branch: "main",
            base_sha: "a".repeat(40),
            head_sha: "b".repeat(40),
            gate: "release-qa",
            round: 1,
            author_session_id: "auth-1",
          },
        });

        const leaseA = a.acquireSettleLease("r-concurrent", "tok-a", "2026-12-06T00:00:01Z");
        const leaseB = b.acquireSettleLease("r-concurrent", "tok-b", "2026-12-06T00:00:01Z");
        expect([leaseA, leaseB].filter(Boolean)).toHaveLength(1);
      } finally {
        a.close();
        b.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("detects corrupted frame payloads via SHA-256 checksum", () => {
    const valid = encodeFrame('{"ok":true}', "frame001");
    const lines = valid.split("\n");
    lines[1] = "AAAA" + (lines[1]?.slice(4) ?? "");
    expect(() => decodeFrame(lines.join("\n"))).toThrow(/checksum mismatch/i);
  });

  const makeQaRoundEvent = (
    runId: string,
    at: string,
    repo: string,
    branch: string,
    baseSha: string,
    headSha: string,
    reason = runId,
    author = "auth-1",
  ) => ({
    run_id: runId,
    at,
    phase: "running" as const,
    kind: "run_created" as const,
    decision: "",
    reason,
    evidence_ref: "",
    result: "dispatched",
    rollback_plan: "",
    payload: {
      repo,
      branch,
      base_sha: baseSha,
      head_sha: headSha,
      gate: "release-qa",
      author_session_id: author,
    },
  });

  it("keeps runs rebuilds inside an IMMEDIATE transaction during appendEvent and rebuildRuns", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-wal-rebuild-"));
    const dbPath = join(dir, "ledger.v1.sqlite");
    const repo = "matrix7095/owlgate";
    const branch = "fix/concurrent-runs";
    const baseSha = "a".repeat(40);
    const headSha = "b".repeat(40);
    try {
      const writer = new SqliteLedger(dbPath);
      const observer = new SqliteLedger(dbPath);
      const contender = new SqliteLedger(dbPath);
      try {
        contender.db.exec("PRAGMA busy_timeout = 0;");

        for (let i = 1; i <= 2; i += 1) {
          const reserved = writer.reserveReleaseQaRound({
            repo,
            branch,
            baseSha,
            maxRounds: 2,
            maxExtendedRounds: 2,
            extended: true,
            event: makeQaRoundEvent(`qa-r${i}`, `2026-12-06T00:00:0${i}Z`, repo, branch, baseSha, headSha),
          });
          expect(reserved.ok).toBe(true);
        }
        expect(observer.countRoundsForBranchBase(repo, branch, baseSha)).toBe(2);

        const observedCounts: number[] = [];
        const contenderResults: string[] = [];

        writer.db.function("observe_mid_rebuild", () => {
          observedCounts.push(observer.countRoundsForBranchBase(repo, branch, baseSha));
          try {
            const res = contender.reserveReleaseQaRound({
              repo,
              branch,
              baseSha,
              maxRounds: 2,
              maxExtendedRounds: 2,
              extended: true,
              event: makeQaRoundEvent(
                `qa-sneak-${contenderResults.length}`,
                "2026-12-06T00:01:00Z",
                repo,
                branch,
                baseSha,
                headSha,
                "sneak round",
                "auth-2",
              ),
            });
            contenderResults.push(res.ok ? `RESERVED:${res.round}` : `REJECTED:${res.code}`);
          } catch (err) {
            contenderResults.push(`LOCKED:${err instanceof Error ? err.message : String(err)}`);
          }
          return 0;
        });

        writer.db.exec(`
          CREATE TEMP TRIGGER trg_observe_runs_insert
          BEFORE INSERT ON runs
          BEGIN
            SELECT observe_mid_rebuild();
          END;
        `);

        writer.appendEvent({
          run_id: "qa-r1",
          at: "2026-12-06T00:00:10Z",
          phase: "completed",
          kind: "settled",
          decision: "REJECTED",
          reason: "round 1 rejected",
          evidence_ref: "",
          result: "SETTLED_REJECTED",
          rollback_plan: "",
          payload: { gate: "release-qa", decision: "REJECTED", reviewer_session_id: "rev-1" },
        });
        writer.rebuildRuns();
        writer.db.exec("DROP TRIGGER temp.trg_observe_runs_insert;");

        expect(observedCounts.length).toBeGreaterThanOrEqual(4);
        expect(observedCounts).toEqual(Array(observedCounts.length).fill(2));
        expect(contenderResults.length).toBe(observedCounts.length);
        expect(contenderResults.every((entry) => entry.startsWith("LOCKED:"))).toBe(true);

        const after = observer.reserveReleaseQaRound({
          repo,
          branch,
          baseSha,
          maxRounds: 2,
          maxExtendedRounds: 2,
          extended: true,
          event: makeQaRoundEvent("qa-r3", "2026-12-06T00:02:00Z", repo, branch, baseSha, headSha),
        });
        expect(after).toEqual({ ok: false, code: "MAX_EXTENDED_ROUNDS_EXCEEDED", prevRounds: 2 });
      } finally {
        contender.close();
        observer.close();
        writer.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rolls back events and runs atomically when a rebuild fails mid-way", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-wal-rollback-"));
    const dbPath = join(dir, "ledger.v1.sqlite");
    const repo = "matrix7095/owlgate";
    const branch = "fix/atomic-rollback";
    const baseSha = "c".repeat(40);
    const headSha = "d".repeat(40);
    try {
      const ledger = new SqliteLedger(dbPath);
      try {
        for (let i = 1; i <= 2; i += 1) {
          const reserved = ledger.reserveReleaseQaRound({
            repo,
            branch,
            baseSha,
            maxRounds: 2,
            maxExtendedRounds: 2,
            extended: true,
            event: makeQaRoundEvent(`qa-rb-${i}`, `2026-12-06T00:00:0${i}Z`, repo, branch, baseSha, headSha),
          });
          expect(reserved.ok).toBe(true);
        }

        const initialEventCount = ledger.listEvents().length;
        ledger.db.exec(`
          CREATE TEMP TRIGGER trg_fail_second_insert
          BEFORE INSERT ON runs
          WHEN (SELECT COUNT(*) FROM runs) >= 1
          BEGIN
            SELECT RAISE(ABORT, 'injected mid-rebuild failure');
          END;
        `);

        expect(() =>
          ledger.appendEvent({
            run_id: "qa-rb-1",
            at: "2026-12-06T00:00:10Z",
            phase: "completed",
            kind: "settled",
            decision: "REJECTED",
            reason: "should roll back",
            evidence_ref: "",
            result: "SETTLED_REJECTED",
            rollback_plan: "",
            payload: { gate: "release-qa", decision: "REJECTED" },
          }),
        ).toThrow(/injected mid-rebuild failure/);
        expect(() => ledger.rebuildRuns()).toThrow(/injected mid-rebuild failure/);
        ledger.db.exec("DROP TRIGGER temp.trg_fail_second_insert;");

        expect(ledger.listEvents()).toHaveLength(initialEventCount);
        expect(ledger.countRoundsForBranchBase(repo, branch, baseSha)).toBe(2);
        const third = ledger.reserveReleaseQaRound({
          repo,
          branch,
          baseSha,
          maxRounds: 2,
          maxExtendedRounds: 2,
          extended: true,
          event: makeQaRoundEvent("qa-rb-3", "2026-12-06T00:00:20Z", repo, branch, baseSha, headSha),
        });
        expect(third).toEqual({ ok: false, code: "MAX_EXTENDED_ROUNDS_EXCEEDED", prevRounds: 2 });
      } finally {
        ledger.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces maxExtendedRounds under concurrent multi-process WAL rebuilds and reservations", async () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-wal-mp-"));
    const dbPath = join(dir, "ledger.v1.sqlite");
    const repo = "matrix7095/owlgate";
    const branch = "fix/mp-round-cap";
    const baseSha = "e".repeat(40);
    const headSha = "f".repeat(40);
    const ledgerModuleUrl = pathToFileURL(resolve(process.cwd(), "src/adapters/sqlite/ledger.ts")).href;

    const runChild = (script: string, extraEnv: Record<string, string>) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolvePromise, rejectPromise) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "--input-type=module", "-e", script],
          { cwd: process.cwd(), env: { ...process.env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
        child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
        child.on("error", rejectPromise);
        child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
      });

    try {
      const seed = new SqliteLedger(dbPath);
      try {
        for (let i = 1; i <= 2; i += 1) {
          const res = seed.reserveReleaseQaRound({
            repo,
            branch,
            baseSha,
            maxRounds: 2,
            maxExtendedRounds: 2,
            extended: true,
            event: makeQaRoundEvent(`qa-cap-${i}`, `2026-12-06T00:00:0${i}Z`, repo, branch, baseSha, headSha),
          });
          expect(res.ok).toBe(true);
        }
        for (let i = 1; i <= 15; i += 1) {
          seed.appendEvent({
            ...makeQaRoundEvent(`bg-run-${i}`, "2026-12-06T00:00:10Z", repo, `other-${i}`, baseSha, headSha, "bg", "auth-bg"),
            payload: { repo, branch: `other-${i}`, base_sha: baseSha, head_sha: headSha, gate: "release-qa", round: 1, author_session_id: "auth-bg" },
          });
        }
      } finally {
        seed.close();
      }

      const barrier = `
        import { existsSync, writeFileSync } from "node:fs";
        const { SqliteLedger } = await import(process.env.LEDGER_MODULE_URL);
        const ledger = new SqliteLedger(process.env.DB_PATH);
        const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
        writeFileSync(process.env.READY_SELF, "1");
        const deadline = Date.now() + 3000;
        while (!existsSync(process.env.READY_PEER) && Date.now() < deadline) {
          Atomics.wait(sleepBuf, 0, 0, 10);
        }
      `;

      const rebuilderScript = `${barrier}
        try {
          for (let i = 0; i < 30; i += 1) {
            ledger.appendEvent({
              run_id: "bg-run-1", at: "2026-12-06T00:01:00Z", phase: "running", kind: "state_changed",
              decision: "", reason: "tick " + i, evidence_ref: "", result: "tick", rollback_plan: "", payload: { tick: i },
            });
            ledger.rebuildRuns();
          }
          console.log(JSON.stringify({ ok: true }));
        } finally { ledger.close(); }
      `;

      const submitterScript = `${barrier}
        let minObserved = Infinity, accepted = 0, rejected = 0;
        try {
          for (let i = 0; i < 30; i += 1) {
            const count = ledger.countRoundsForBranchBase(process.env.REPO, process.env.BRANCH, process.env.BASE_SHA);
            if (count < minObserved) minObserved = count;
            const res = ledger.reserveReleaseQaRound({
              repo: process.env.REPO, branch: process.env.BRANCH, baseSha: process.env.BASE_SHA,
              maxRounds: 2, maxExtendedRounds: 2, extended: true,
              event: {
                run_id: "qa-race-" + i, at: "2026-12-06T00:02:00Z", phase: "running", kind: "run_created",
                decision: "", reason: "race " + i, evidence_ref: "", result: "dispatched", rollback_plan: "",
                payload: { repo: process.env.REPO, branch: process.env.BRANCH, base_sha: process.env.BASE_SHA, head_sha: process.env.HEAD_SHA, gate: "release-qa", author_session_id: "auth-race" },
              },
            });
            if (res.ok) accepted += 1; else rejected += 1;
          }
          console.log(JSON.stringify({ minObserved, accepted, rejected }));
        } finally { ledger.close(); }
      `;

      const readyRebuilder = join(dir, "ready-rebuilder");
      const readySubmitter = join(dir, "ready-submitter");
      const commonEnv = { LEDGER_MODULE_URL: ledgerModuleUrl, DB_PATH: dbPath, REPO: repo, BRANCH: branch, BASE_SHA: baseSha, HEAD_SHA: headSha };
      const [rebuilderRes, submitterRes] = await Promise.all([
        runChild(rebuilderScript, { ...commonEnv, READY_SELF: readyRebuilder, READY_PEER: readySubmitter }),
        runChild(submitterScript, { ...commonEnv, READY_SELF: readySubmitter, READY_PEER: readyRebuilder }),
      ]);

      expect(rebuilderRes.code, rebuilderRes.stderr).toBe(0);
      expect(submitterRes.code, submitterRes.stderr).toBe(0);
      expect(JSON.parse(submitterRes.stdout.trim())).toEqual({ minObserved: 2, accepted: 0, rejected: 30 });

      const verify = new SqliteLedger(dbPath);
      try {
        expect(verify.countRoundsForBranchBase(repo, branch, baseSha)).toBe(2);
      } finally {
        verify.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
