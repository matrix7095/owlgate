// Runs inside Node with Orca's own test hooks (orca/testing): mounts the plugin's worker and panel
// on Orca's stand-in host for each scenario in panel.check.ts, exactly as `orca plugin check` does,
// runs any presses a job lists, and prints the validated tree Orca would draw.
import { sampleQuestion } from "./sample-question.mjs";
const { mount, mockHost, mountWorker } = await import("orca/testing");
const { panel, entry, fixture, main, jobs } = JSON.parse(process.env.OWLGATE_PANEL_JOBS);
const loaded = await import(fixture);
const scenarios = loaded.default ?? loaded.scenarios;
// A query value written as { "re": "..." } matches as a regular expression.
const query = (q) => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v && typeof v === "object" && "re" in v ? new RegExp(v.re) : v]));
const results = [];
for (const job of jobs) {
  const result = { id: job.id, scenario: job.scenario, issues: [], warnings: [] };
  const options = scenarios[job.scenario];
  if (!options) { result.issues.push(`no scenario ${job.scenario} in panel.check`); results.push(result); continue; }
  const { persisted, theme, events, ...hostOptions } = job.sampleQuestion
    ? sampleQuestion(options, job.scenario.endsWith("_en")) : options;
  const host = mockHost(hostOptions);
  let worker = null;
  try {
    if (main) worker = await mountWorker(await import(main), { host });
    const mounted = await mount(await import(entry), { host, panelId: panel, persisted, theme: job.theme ?? theme });
    for (const { event, payload } of events ?? []) await mounted.emit(event, payload);
    for (const act of job.acts ?? []) await mounted.press(query(act.press));
    result.tree = mounted.drawnTree();
    result.issues.push(...mounted.errors.map((e) => e.message ?? String(e)));
    result.warnings.push(...mounted.warnings);
    await mounted.unmount();
  } catch (error) {
    result.issues.push(String(error?.message ?? error));
  }
  try { await worker?.deactivate(); } catch {}
  results.push(result);
}
process.stdout.write("\n__OWLGATE_TREES__" + JSON.stringify(results));
