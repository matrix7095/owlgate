import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runLimited, verifyCapacity, withVerifyLock } from "./verify-scheduling.ts";

const ROOT = resolve(import.meta.dirname, "..");
const NODE = process.execPath;
const TSC_BIN = resolve(ROOT, "node_modules", "typescript", "bin", "tsc");
const VITEST_BIN = resolve(ROOT, "node_modules", "vitest", "vitest.mjs");

type VerifyArtifact = "sources" | "bundles" | "dist";

type InProcOut = { readonly ok: boolean; readonly summary: string; readonly errors: readonly string[] };

interface TaskSpec {
  readonly name: string;
  readonly args?: readonly string[];
  readonly run?: () => Promise<InProcOut>;
  readonly reads: readonly VerifyArtifact[];
  readonly writes: readonly VerifyArtifact[];
}

const loadMod = (rel: string) => import(pathToFileURL(resolve(ROOT, rel)).href) as Promise<Record<string, (...a: unknown[]) => unknown>>;
const inProc = (name: string, run: () => Promise<InProcOut>): TaskSpec => ({ name, run, reads: ["sources"], writes: [] });

const PHASE1_SUBPROCESS_TASKS: readonly TaskSpec[] = [
  { name: "typecheck", args: [TSC_BIN, "--noEmit"], reads: ["sources"], writes: [] },
  { name: "contracts:check", args: ["tools/generate-contracts.ts", "--check"], reads: ["sources"], writes: [] },
  { name: "i18n:check", args: ["--import", "tsx", "tools/compile-i18n.ts", "--check"], reads: ["sources"], writes: [] },
  { name: "docs:check", args: ["tools/showcase-sync.ts", "--check"], reads: ["sources"], writes: [] },
];

const PHASE1_INPROCESS_TASKS: readonly TaskSpec[] = [
  inProc("check:deps", async () => {
    const m = await loadMod("tools/check-deps.ts"), r = (m["runDependenciesCheck"] as (root: string) => { ok: boolean; runtimeCount: number; errors: readonly string[] })(ROOT);
    return { ok: r.ok, summary: `OK: Dependency policy passed (${r.runtimeCount}/${String(m["MAX_RUNTIME_DEPENDENCIES"])} runtime deps, 0 install scripts).`, errors: r.errors };
  }),
  inProc("check:workflows", async () => {
    const r = ((await loadMod("tools/check-workflows.ts"))["checkWorkflows"] as (root: string) => { ok: boolean; checkedFiles: number; errors: readonly string[] })(ROOT);
    return { ok: r.ok, summary: `OK: ${r.checkedFiles} GitHub workflow(s) passed SHA pin, script, and injection checks.`, errors: r.errors };
  }),
  inProc("check:invariants", async () => {
    const r = ((await loadMod("tools/check-invariants.ts"))["checkInvariantSync"] as () => { ok: boolean; docIds: readonly string[]; missingTests: readonly string[]; undocumentedTests: readonly string[] })();
    return { ok: r.ok, summary: `OK: ${r.docIds.length} invariants matched 1:1 with tests/invariants/INV-*.test.ts.`, errors: [...r.missingTests.map((id) => `Missing: ${id}`), ...r.undocumentedTests.map((id) => `Undocumented: ${id}`)] };
  }),
  inProc("check:rules", async () => {
    const r = ((await loadMod("tools/check-rules.ts"))["checkRulesTable"] as () => { ok: boolean; checkedCount: number; errors: readonly string[] })();
    return { ok: r.ok, summary: `OK: ${r.checkedCount} rules in docs/rules.md have valid enforcers.`, errors: r.errors };
  }),
  inProc("check:exceptions", async () => ((await loadMod("tools/check-exceptions.ts"))["runExceptionsCheck"] as (root: string) => InProcOut)(ROOT)),
  inProc("check:schema-compat", async () => ((await loadMod("tools/check-schema-compat.ts"))["runSchemaCompatCheck"] as (root: string) => InProcOut)(ROOT)),
];

const BUILD_LANE_TASKS: readonly TaskSpec[] = [
  { name: "build", args: ["tools/build.ts"], reads: ["sources"], writes: ["bundles", "dist"] },
  { name: "check:plugin-deps", args: ["tools/check-plugin-deps.ts"], reads: ["sources", "bundles"], writes: [] },
];

function assertNoConcurrentArtifactOverlap(
  parallelTasks: readonly TaskSpec[],
  buildLaneTasks: readonly TaskSpec[],
): void {
  const buildWrites = new Set<VerifyArtifact>(buildLaneTasks.flatMap((t) => t.writes));
  for (const task of parallelTasks) {
    if (task.writes.length > 0) {
      throw new Error(`Parallel read-only task "${task.name}" declares writes: ${task.writes.join(", ")}`);
    }
    const overlap = task.reads.filter((a) => buildWrites.has(a));
    if (overlap.length > 0) {
      throw new Error(`Parallel task "${task.name}" reads build-written artifacts: ${overlap.join(", ")}`);
    }
  }
}

interface TaskResult {
  readonly name: string;
  readonly code: number;
  readonly output: string;
  readonly ms: number;
}

function runBuffered(task: TaskSpec): Promise<TaskResult> {
  if (task.run) {
    const start = Date.now();
    return task.run().then(
      (res) => ({ name: task.name, code: res.ok ? 0 : 1, output: res.ok ? res.summary : `ERROR: ${task.name}\n${res.errors.map((e) => `  - ${e}`).join("\n")}`, ms: Date.now() - start }),
      (err: unknown) => ({ name: task.name, code: 1, output: err instanceof Error ? err.stack ?? err.message : String(err), ms: Date.now() - start }),
    );
  }
  return new Promise((resolveTask) => {
    const start = Date.now();
    const child = spawn(NODE, [...(task.args ?? [])], {
      cwd: ROOT,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: string[] = [];
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d: string) => chunks.push(d));
    child.stderr.on("data", (d: string) => chunks.push(d));
    child.on("error", (err) => {
      resolveTask({
        name: task.name,
        code: 1,
        output: `${chunks.join("")}\n${err.message}`,
        ms: Date.now() - start,
      });
    });
    child.on("close", (code, signal) => {
      resolveTask({
        name: task.name,
        code: code ?? (signal ? 1 : 0),
        output: chunks.join(""),
        ms: Date.now() - start,
      });
    });
  });
}

async function runChain(tasks: readonly TaskSpec[]): Promise<TaskResult[]> {
  const results: TaskResult[] = [];
  for (const task of tasks) {
    const res = await runBuffered(task);
    results.push(res);
    if (res.code !== 0) break;
  }
  return results;
}

function runInherited(args: readonly string[], extraEnv?: Record<string, string>): Promise<number> {
  return new Promise((resolveCode) => {
    const child = spawn(NODE, [...args], {
      cwd: ROOT,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
      stdio: "inherit",
    });
    child.on("error", () => resolveCode(1));
    child.on("close", (code, signal) => resolveCode(code ?? (signal ? 1 : 0)));
  });
}

async function main(): Promise<number> {
  assertNoConcurrentArtifactOverlap([...PHASE1_SUBPROCESS_TASKS, ...PHASE1_INPROCESS_TASKS], BUILD_LANE_TASKS);
  const t0 = Date.now();
  const groups = [...PHASE1_SUBPROCESS_TASKS.map((task) => [task]), PHASE1_INPROCESS_TASKS, BUILD_LANE_TASKS];
  const limit = Math.min(groups.length, verifyCapacity().workers);
  console.log(`[verify] Running ${groups.length} check groups with up to ${limit} in parallel.`);
  const allPhase1 = (await runLimited(groups, limit, runChain)).flat();
  const failed = allPhase1.filter((r) => r.code !== 0);

  for (const r of allPhase1) {
    const tag = r.code === 0 ? "PASS" : "FAIL";
    const trimmed = r.output.trim();
    if (r.code === 0) {
      const summaryLine = trimmed.split(/\r?\n/).at(-1) ?? "ok";
      console.log(`[verify] ${tag} ${r.name} (${r.ms}ms): ${summaryLine}`);
    } else {
      console.error(`\n[verify] ${tag} ${r.name} (exit ${r.code}, ${r.ms}ms):\n${trimmed}\n`);
    }
  }

  if (failed.length > 0) {
    console.error(`[verify] Phase 1 failed (${failed.map((f) => f.name).join(", ")}).`);
    return 1;
  }

  const { workers, extendTestTimeout } = verifyCapacity();
  const maxWorkers = process.env.VITEST_MAX_WORKERS || String(workers);
  console.log(`[verify] Phase 1 passed in ${Date.now() - t0}ms; running vitest (maxWorkers=${maxWorkers})...`);
  const vitestArgs = [VITEST_BIN, "run", `--maxWorkers=${maxWorkers}`, ...(extendTestTimeout ? ["--testTimeout=45000"] : [])];
  const isolatedTmp = mkdtempSync(join(tmpdir(), "owlgate-verify-tmp-"));
  try {
    return await runInherited(vitestArgs, { TMPDIR: isolatedTmp, TMP: isolatedTmp, TEMP: isolatedTmp });
  } finally {
    rmSync(isolatedTmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

process.exitCode = await withVerifyLock(ROOT, main);
