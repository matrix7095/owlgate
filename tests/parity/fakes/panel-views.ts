// Draws the panel of one build with the reference's sample data, then uses each control once. Prints what it draws and what it asks the worker for.
import { join } from "node:path";
import { FakeTime } from "./fake-time.js";

const [build, samples] = process.argv.slice(2) as [string, string];
FakeTime.install(Date.UTC(2026, 0, 1, 12));
const { collectText, loadPanelCheckScenarios, mountPanel, usePanelOf } = await import("../../plugin/helpers/panel-harness.js");
type Node = { readonly type: unknown; readonly props: Record<string, any> };

process.chdir(samples);
const scenarios = loadPanelCheckScenarios({ nowMs: Date.now() });
process.chdir(build);
await usePanelOf(join(build, "src"));

function draw(tree: unknown): { lines: string[]; controls: Node[] } {
  const lines: string[] = [], controls: Node[] = [];
  const visit = (node: unknown, depth: number): void => {
    if (Array.isArray(node)) { for (const n of node) visit(n, depth); return; }
    if (typeof node === "string" || typeof node === "number") { lines.push(`${" ".repeat(depth)}${node}`); return; }
    if (!node || typeof node !== "object") return;
    const { type, props } = node as Node;
    if (typeof type === "function") { visit(type(props ?? {}), depth); return; }
    if (typeof type !== "string") { visit(props?.["children"], depth); return; }
    const { children, ...rest } = props ?? {};
    if (rest["onPress"] || rest["onChange"]) controls.push(node as Node);
    // The order in which a component names its props is not something a user can see.
    const sorted = Object.fromEntries(Object.entries(rest).sort(([x], [y]) => (x < y ? -1 : 1)));
    lines.push(`${" ".repeat(depth)}<${type} ${JSON.stringify(sorted, (_, v: unknown) => (typeof v === "function" ? "<action>" : v && typeof v === "object" && "type" in v && "props" in v ? collectText(v) : v))}>`);
    visit(children, depth + 1);
  };
  visit(tree, 0);
  return { lines, controls };
}
const uses = ({ props }: Node): (() => void)[] => props["disabled"] ? [] : [
  ...(props["onPress"] ? [() => props["onPress"]()] : []),
  ...(props["onChange"] ? (Array.isArray(props["options"]) ? props["options"].map((o: any) => o.value ?? o) : typeof props["checked"] === "boolean" ? [!props["checked"]] : typeof props["value"] === "number" ? [props["value"] + 1] : ["7"]).map((v: unknown) => () => props["onChange"](v)) : []),
];

const out: Record<string, object> = {};
for (const [name, scenario] of Object.entries(scenarios)) {
  const open = async () => {
    const panel = mountPanel({ requests: scenario.requests ?? {}, initialStorage: { ...scenario.storage }, locale: scenario.storage?.["panel.locale"] === "en" ? "en" : "zh-CN", validate: false });
    panel.setup();
    await panel.flush();
    return panel;
  };
  const first = await open(), before = draw(first.Panel());
  first.dispose();
  const used: Record<string, object> = {};
  // The two languages have the same controls.
  const count = name.endsWith("_en") ? 0 : before.controls.flatMap(uses).length;
  for (let i = 0; i < count; i++) {
    const panel = await open(), action = draw(panel.Panel()).controls.flatMap((c) => uses(c).map((use) => ({ use, label: `${String(c.type)} ${String(c.props["label"] ?? collectText(c))}`.trim() })))[i]!;
    const asked = panel.requestsSent.length;
    let error: string | undefined;
    try { action.use(); await panel.flush(); FakeTime.runTimers(); await panel.flush(); } catch (e) { error = String(e); }
    const after = draw(panel.Panel()).lines, had = new Set(before.lines), has = new Set(after);
    used[`${i} ${action.label}`] = { error, asks: panel.requestsSent.slice(asked), stores: Object.fromEntries(panel.storage), shows: after.filter((l) => !had.has(l)), hides: before.lines.filter((l) => !has.has(l)), files: panel.filesSaved, urls: panel.openedUrls };
    panel.dispose();
  }
  out[name] = { draws: before.lines, used };
}
process.stdout.write(JSON.stringify(out), () => process.exit(0));
