import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { OLD_STATUS, plantDefect, prepareBuild, REFERENCE } from "./builds.js";
import { differences, type Difference, type Span } from "./compare.js";
import { DEFECTS } from "./defects.js";
import { intentOf } from "./intended.js";
import { Sandbox, type Build, type RemoteBuilds } from "./sandbox.js";
import { SCENARIOS, type Scenario } from "./scenarios.js";

/**
 * The judge: plays every scenario on a released build and on the current one, and lists each difference that a user, an agent or GitHub could see.
 *
 *   node --import tsx tests/parity/run.ts [name…]                  the release against `dist/` (run `pnpm run build` first)
 *   node --import tsx tests/parity/run.ts --new next [name…]       the release against the rewrite (run `node tools/build.ts --next` first)
 *   node --import tsx tests/parity/run.ts --new v5.2.7             the release against itself: any difference is noise in the judge
 *   node --import tsx tests/parity/run.ts --self-check [name…]     plants each defect of defects.ts and requires that it is seen
 *
 * `--keep` leaves the sandboxes and both observations on disk.
 */
const { values, positionals } = parseArgs({ allowPositionals: true, options: { old: { type: "string" }, new: { type: "string" }, "self-check": { type: "boolean" }, keep: { type: "boolean" } } });
const work = mkdtempSync(join(tmpdir(), "owlgate-parity-"));
process.env["NODE_COMPILE_CACHE"] = join(work, "compile-cache");
function wanted<T extends { name: string }>(items: readonly T[]): readonly T[] {
  const unknown = positionals.filter((p) => !items.some((i) => i.name.includes(p)));
  if (unknown.length > 0) throw new Error(`No name contains: ${unknown.join(", ")}. Names: ${items.map((i) => i.name).join(", ")}`);
  return items.filter((i) => positionals.length === 0 || positionals.some((p) => i.name.includes(p)));
}

interface Run extends Span { readonly seen: unknown }
/** Both builds run at the same path, one after the other, because hashes and output contain paths. */
async function observe(scenario: Scenario, build: Build, remotes: RemoteBuilds, slot: string, label: string): Promise<Run> {
  const box = join(work, slot, "box");
  mkdirSync(box, { recursive: true });
  const sandbox = new Sandbox(box, build, remotes, reference);
  try {
    await scenario.play(sandbox);
    return { startedAt: sandbox.startedAt, seen: await sandbox.observe(), endedAt: Date.now() };
  } finally {
    await sandbox.dispose();
    renameSync(box, join(work, slot, label));
    if (!values.keep) rmSync(join(work, slot, label), { recursive: true, force: true, maxRetries: 5 });
  }
}
async function compare(scenario: Scenario, oldBuild: Build, newBuild: Build, remotes: RemoteBuilds, slot: string): Promise<Difference[]> {
  const a = await observe(scenario, oldBuild, remotes, slot, "old"), b = await observe(scenario, newBuild, remotes, slot, "new");
  cover(a.seen);
  if (values.keep) { writeFileSync(join(work, slot, "old.json"), JSON.stringify(a.seen, null, 1)); writeFileSync(join(work, slot, "new.json"), JSON.stringify(b.seen, null, 1)); }
  return differences(a.seen, b.seen, a, b);
}

async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 1) }, async () => { for (let item = queue.shift(); item; item = queue.shift()) await work(item); }));
}

/** The reference lists its own commands and requests. Those that no scenario uses are not judged at all. */
const known = new Set<string>(), used = new Set<string>();
function cover(seen: any): void {
  for (const { cli, rpc, together, out } of seen.steps) {
    for (const method of [rpc, ...(together ?? []).map(([name]: [string]) => name)]) if (method) used.add(`request ${method}`);
    if (!cli) continue;
    for (const name of Object.keys((cli.includes("--help") && out?.data?.commands) || {})) known.add(`command ${name}`);
    if (!cli.includes("--help")) for (let words = cli.length; words > 0; words--) used.add(`command ${cli.slice(0, words).join(" ")}`);
  }
  for (const method of seen.plugin?.handlers ?? []) known.add(`request ${method}`);
}

const short = (v: unknown) => { const s = JSON.stringify(v) ?? "(absent)"; return s.length > 300 ? `${s.slice(0, 300)}…` : s; };
let failed = 0;
const report = (ok: boolean, name: string, startedAt: number, detail: readonly string[] = []) => {
  if (!ok) failed += 1;
  console.log([`${ok ? "ok  " : "FAIL"} ${name} (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`, ...detail].join("\n"));
};
const explain = (diffs: readonly Difference[]) => [...diffs.slice(0, 12).map((d) => `     ${d.path}\n       old ${short(d.old)}\n       new ${short(d.new)}`), ...(diffs.length > 12 ? [`     … ${diffs.length - 12} more`] : [])];

const reference = join(work, "old-build");
try {
  prepareBuild(values.old ?? REFERENCE, reference);
  const remotes: RemoteBuilds = { [REFERENCE]: prepareBuild(REFERENCE, join(work, "remote-new")), [OLD_STATUS]: prepareBuild(OLD_STATUS, join(work, "remote-old")) };
  if (values["self-check"]) {
    await inParallel(wanted(DEFECTS), async (defect) => {
      const startedAt = Date.now(), scenario = SCENARIOS.find((s) => s.name === defect.scenario);
      if (!scenario) throw new Error(`Unknown scenario ${defect.scenario}`);
      const broken = plantDefect(reference, join(work, `defect-${defect.name}`), defect.file, defect.find, defect.replace);
      try {
        const diffs = await compare(scenario, reference, broken, remotes, `defect-run-${defect.name}`), seen = diffs.find((d) => defect.at.test(d.path));
        report(!!seen, `catches ${defect.name}`, startedAt, seen ? [`     by ${seen.path}`] : [`     ${defect.scenario} shows no difference at ${defect.at}`, ...explain(diffs)]);
      } catch (e) { report(false, `catches ${defect.name}`, startedAt, [`     ${String(e)}`]); }
    });
  } else {
    const candidate = prepareBuild(values.new ?? ".", join(work, "new-build"));
    await inParallel(wanted(SCENARIOS), async (scenario) => {
      const startedAt = Date.now();
      try {
        const diffs = await compare(scenario, reference, candidate, remotes, scenario.name), open = diffs.filter((d) => !intentOf(scenario.name, d));
        const intents = new Set(diffs.flatMap((d) => intentOf(scenario.name, d)?.reason ?? []));
        report(open.length === 0, scenario.name, startedAt, [...[...intents].map((reason) => `     on purpose: ${reason}`), ...explain(open)]);
      }
      catch (e) { report(false, scenario.name, startedAt, [`     ${e instanceof Error ? e.stack : String(e)}`]); }
    });
    const missed = [...known].filter((name) => !used.has(name));
    if (positionals.length === 0) report(known.size > 0 && missed.length === 0, `covers all ${known.size} commands and requests`, Date.now(), missed.map((name) => `     no scenario uses ${name}`));
  }
} finally {
  if (values.keep) console.log(`Kept ${work}`); else rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exitCode = failed ? 1 : 0;
