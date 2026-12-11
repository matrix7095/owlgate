import { spawn } from "node:child_process";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const NODE = process.execPath;
const TSC_BIN = resolve(ROOT, "node_modules", "typescript", "bin", "tsc");
const VITEST_BIN = resolve(ROOT, "node_modules", "vitest", "vitest.mjs");

type VerifyArtifact = "sources" | "bundles" | "dist";

interface TaskSpec {
  readonly name: string;
  readonly args: readonly string[];
  readonly reads: readonly VerifyArtifact[];
  readonly writes: readonly VerifyArtifact[];
}

const PHASE1_READONLY_TASKS: readonly TaskSpec[] = [
  { name: "typecheck", args: [TSC_BIN, "--noEmit"], reads: ["sources"], writes: [] },
  { name: "contracts:check", args: ["--import", "tsx", "tools/generate-contracts.ts", "--check"], reads: ["sources"], writes: [] },
  { name: "i18n:check", args: ["--import", "tsx", "tools/compile-i18n.ts", "--check"], reads: ["sources"], writes: [] },
  { name: "check:deps", args: ["--import", "tsx", "tools/check-deps.ts"], reads: ["sources"], writes: [] },
  { name: "check:workflows", args: ["--import", "tsx", "tools/check-workflows.ts"], reads: ["sources"], writes: [] },
  { name: "check:invariants", args: ["--import", "tsx", "tools/check-invariants.ts"], reads: ["sources"], writes: [] },
  { name: "check:rules", args: ["--import", "tsx", "tools/check-rules.ts"], reads: ["sources"], writes: [] },
  { name: "check:exceptions", args: ["--import", "tsx", "tools/check-exceptions.ts"], reads: ["sources"], writes: [] },
  { name: "check:schema-compat", args: ["--import", "tsx", "tools/check-schema-compat.ts"], reads: ["sources"], writes: [] },
  { name: "docs:check", args: ["tools/showcase-sync.ts", "--check"], reads: ["sources"], writes: [] },
];

const BUILD_LANE_TASKS: readonly TaskSpec[] = [
  { name: "build", args: ["--import", "tsx", "tools/build.ts"], reads: ["sources"], writes: ["bundles", "dist"] },
  { name: "check:plugin-deps", args: ["--import", "tsx", "tools/check-plugin-deps.ts"], reads: ["sources", "bundles"], writes: [] },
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
  return new Promise((resolveTask) => {
    const start = Date.now();
    const child = spawn(NODE, [...task.args], {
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

function runInherited(args: readonly string[]): Promise<number> {
  return new Promise((resolveCode) => {
    const child = spawn(NODE, [...args], {
      cwd: ROOT,
      env: process.env,
      stdio: "inherit",
    });
    child.on("error", () => resolveCode(1));
    child.on("close", (code, signal) => resolveCode(code ?? (signal ? 1 : 0)));
  });
}

async function main(): Promise<void> {
  assertNoConcurrentArtifactOverlap(PHASE1_READONLY_TASKS, BUILD_LANE_TASKS);
  const t0 = Date.now();
  const [readonlyResults, buildLaneResults] = await Promise.all([
    Promise.all(PHASE1_READONLY_TASKS.map(runBuffered)),
    runChain(BUILD_LANE_TASKS),
  ]);

  const allPhase1 = [...readonlyResults, ...buildLaneResults];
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
    process.exit(1);
  }

  console.log(`[verify] Phase 1 passed in ${Date.now() - t0}ms; running vitest...`);
  const testExit = await runInherited([VITEST_BIN, "run"]);
  process.exit(testExit);
}

await main();
