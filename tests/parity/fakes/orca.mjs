#!/usr/bin/env node
// Stands in for the Orca CLI. Answers come from <box>/orca.json, and every call goes to <box>/orca.jsonl.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeTerminal, createTerminal, isOpen, listTerminals, readTerminal, sendTerminal } from "./terminals.mjs";

const box = process.env.PARITY_BOX, self = process.env.PARITY_HOST ?? "local";
const argv = process.argv.slice(2), script = JSON.parse(readFileSync(join(box, "orca.json"), "utf8"));
const flag = (name) => { const at = argv.indexOf(`--${name}`); return at < 0 ? undefined : argv[at + 1]; };
const environment = flag("environment") ?? "local", host = environment === "local" ? self : environment;
const profile = { ...script.hosts.local, ...script.hosts[host] };
const op = argv.filter((arg) => !arg.startsWith("--")).slice(0, argv[0] === "--version" ? 0 : 2).join(" ") || argv[0];
const dispatchFile = (id) => join(box, "dispatches", `${id}.json`);
const foreignFile = (id) => join(box, "dispatches", `${id}.collected`);
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

const entry = { host: self, op, argv: [...argv] };
const reply = (result) => { finish({ id: "call", ok: true, result }); };
const refuse = (code, message, data) => { finish({ id: "call", ok: false, error: { code, message, ...(data ? { data } : {}) } }, 1); };
function finish(body, code = 0) {
  appendFileSync(join(box, "orca.jsonl"), `${JSON.stringify({ ...entry, ok: body.ok })}\n`);
  process.stdout.write(`${JSON.stringify(body)}\n`);
  process.exitCode = code;
}
const stdin = () => readFileSync(0, "utf8");

function startWorker(previous) {
  if (script.supervised && (flag("on") || flag("terminal"))) {
    return refuse("invalid_argument", "A worker starts helpers in a new agent on this host; omit --on and --terminal. No effects were applied.", { effectsApplied: false });
  }
  const n = existsSync(join(box, "dispatches")) ? readJson(join(box, "dispatches", "count.json")) + 1 : 1;
  mkdirSync(join(box, "dispatches"), { recursive: true });
  writeFileSync(join(box, "dispatches", "count.json"), String(n));
  const spec = readFileSync(flag(previous ? "body-file" : "spec-file"), "utf8"), conclusion = /conclusion_path:\s*`([^`]+)`/.exec(spec)?.[1];
  entry.spec = spec;
  const kind = spec.includes("Review Task Metadata") ? "review" : spec.includes("## Arbitration Task") ? "arbitrate" : "oracle";
  const queue = script.answers[kind] ?? [], used = join(box, "dispatches", `${kind}.used`);
  const at = existsSync(used) ? Number(readFileSync(used, "utf8")) : 0, step = queue[Math.min(at, queue.length - 1)] ?? { start: "failed" };
  writeFileSync(used, String(at + 1));
  if (step.start === "failed") return refuse("agent_unavailable", "The agent did not start.");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (conclusion && step.answer !== undefined) {
    writeFileSync(conclusion, typeof step.answer === "string" ? step.answer : JSON.stringify(step.answer).replaceAll("<HEAD>", head));
  }
  if (step.start === "mail") return reply({ messageId: "msg_sent" });
  for (const args of step.duringCli ?? []) execFileSync(process.execPath, [process.env.PARITY_CLI, ...args], { stdio: "ignore" });
  if (step.duringSql) { const db = new DatabaseSync(join(process.env.HOME, ".local/state/owlgate/owlgate.v1.sqlite")); db.exec(step.duringSql); db.close(); }
  if (step.duringShell) execFileSync("bash", ["-c", step.duringShell]);
  const id = `dispatch_${n}`, run = previous?.run ?? flag("run") ?? `run_${n}`, terminal = previous?.terminal ?? flag("terminal") ?? `term_worker_${n}`;
  writeFileSync(dispatchFile(id), JSON.stringify({ id, run, task: `task_${n}`, terminal, outcome: step.outcome ?? "succeeded", question: step.question ?? null, collected: false, released: false }));
  reply({ runId: run, taskId: `task_${n}`, dispatchId: id, terminal, state: step.start === "unknown" ? "start_unknown" : "ready", keptOpen: true,
    ...(previous ? { delivery: "follow_up", followUpOf: previous.id } : {}), ...step.receipt });
}

function workerStatus(id) {
  const d = readJson(dispatchFile(id));
  if (d.question) return { dispatch: { id }, status: { worker: "running", liveness: "alive" }, attention: ["input"], projection: { outcome: "in_progress", stage: { worker: "running", dispatch: "dispatched", activity: "waiting" }, attention: { categories: ["input"], requiresAction: true } } };
  const ok = d.outcome === "succeeded";
  return { dispatch: { id }, status: { worker: d.outcome, liveness: "alive", terminal: "running" }, projection: { outcome: ok ? "succeeded" : "failed", stage: { worker: d.outcome, dispatch: ok ? "completed" : "failed", activity: "done" }, attention: { categories: [], requiresAction: false } } };
}

function messages(run) {
  const all = Array.from({ length: existsSync(join(box, "dispatches", "count.json")) ? readJson(join(box, "dispatches", "count.json")) : 0 }, (_, i) => `dispatch_${i + 1}`)
    .filter((id) => existsSync(dispatchFile(id))).map((id) => readJson(dispatchFile(id))).filter((d) => d.run === run);
  const own = all.map((d) => ({ d, id: `msg_${d.id}`, type: d.question ? "question" : "worker_done", from_handle: d.terminal, subject: d.question ? "Question" : "Done", body: d.question ?? "Conclusion written.", delivered_at: d.collected ? "2026-01-01T00:00:00Z" : null, payload: { dispatchId: d.id, taskId: d.task } }));
  return [...own, ...(script.foreignMessages ?? []).map((m) => ({ ...m, foreign: true, delivered_at: existsSync(foreignFile(m.id)) ? "2026-01-01T00:00:00Z" : null }))];
}
const visible = ({ d: _d, foreign: _foreign, ...message }) => message;

const handlers = {
  "agent installed": () => reply({ agents: profile.agents }),
  "agent models": () => { const models = profile.models[flag("agent")]; return models ? reply({ models }) : refuse("probe_failed", "Model list unavailable."); },
  "agent list": () => reply({ agents: profile.worktreeAgents ?? [] }),
  "account list": () => reply({ rateLimits: profile.rateLimits ?? {} }),
  "host list": () => reply({ hosts: [{ kind: "local", name: "this machine", id: "local", machineName: "box", platform: "linux" }, ...paired().map((e) => ({ kind: "environment", ...e, platform: "linux" }))] }),
  "environment list": () => reply({ environments: paired() }),
  "worktree list": () => (script.unreachable?.includes(host) ? refuse("unreachable", "The host does not answer.") : reply({ worktrees: profile.worktrees ?? [] })),
  "project setups": () => reply({ projects: profile.projects ?? [], setups: profile.projects ?? [] }),
  "worktree current": () => (profile.worktrees?.[0] ? reply({ worktree: { displayNameMode: "auto", ...profile.worktrees[0] } }) : refuse("not_found", "No worktree.")),
  "worktree show": () => handlers["worktree current"](),
  "worktree set": () => reply({}),
  "worktree activate": () => reply({}),
  "plugin list": () => reply({ plugins: profile.plugins ?? [] }),
  "plugin update": () => reply({ updated: true }),
  "terminal show": () => reply({ terminal: { handle: flag("terminal"), tabId: "tab", leafId: "leaf", connected: true } }),
  "terminal rename": () => reply({}),
  "terminal list": () => reply({ terminals: listTerminals(box, host).map(({ handle, title }) => ({ handle, title })) }),
  "terminal create": () => reply({ terminal: { handle: createTerminal(box, host, { title: flag("title"), command: flag("command") }) } }),
  "terminal send": () => (sendTerminal(box, flag("terminal"), flag("text")) ? reply({}) : refuse("terminal_not_found", "Terminal not found", { effectsApplied: false })),
  "terminal close": () => { closeTerminal(box, flag("terminal")); reply({}); },
  "terminal read": () => {
    const handle = flag("terminal");
    if (!isOpen(box, handle)) return refuse("terminal_not_found", "Terminal not found", { effectsApplied: false });
    const lines = readTerminal(box, handle), from = Math.min(Number(flag("cursor") ?? 0), lines.length), tail = lines.slice(from, from + Number(flag("limit") ?? 2000));
    reply({ terminal: { status: "running", tail, oldestCursor: "0", nextCursor: String(from + tail.length), latestCursor: String(lines.length), limited: from + tail.length < lines.length } });
  },
  "orchestration worker-start": startWorker,
  "orchestration worker-show": () => reply(workerStatus(flag("dispatch"))),
  "orchestration worker-read": () => reply(workerStatus(flag("dispatch"))),
  "orchestration worker-keep-open": () => reply({}),
  "orchestration worker-stop": () => reply({ state: "stopped" }),
  "orchestration worker-release": () => { const d = readJson(dispatchFile(flag("dispatch"))); writeFileSync(dispatchFile(d.id), JSON.stringify({ ...d, released: true })); reply({ state: d.released ? "already_released" : "released", processAction: "closed" }); },
  "orchestration inbox": () => reply({ messages: messages((flag("terminal") ?? "").replace(/^run:/, "")).map(visible) }),
  "orchestration check": () => {
    const pending = messages(flag("run")).filter((m) => m.delivered_at === null);
    if (!argv.includes("--peek")) {
      entry.collected = pending.map(({ id, type, foreign }) => ({ id, type, owner: foreign ? "other" : "owlgate" }));
      for (const { d, id } of pending) writeFileSync(d ? dispatchFile(d.id) : foreignFile(id), JSON.stringify({ ...d, collected: true }));
    }
    reply({ deliveryId: "delivery", messages: pending.map(visible) });
  },
  "orchestration send": () => {
    const target = /^dispatch:(.+)$/.exec(flag("to"))?.[1];
    if (target && flag("body-file") !== "-") return startWorker(readJson(dispatchFile(target)));
    entry.body = stdin();
    reply({ messageId: "msg_sent" });
  },
};
const paired = () => Object.entries(script.hosts).filter(([name]) => name !== "local").map(([name, h]) => ({ name, id: h.envId ?? `env-${name}`, runtimeId: h.runtimeId ?? `runtime-${name}` }));

if (argv[0] === "--version") { appendFileSync(join(box, "orca.jsonl"), `${JSON.stringify(entry)}\n`); process.stdout.write(`${script.version}\n`); }
else (handlers[op] ?? (() => refuse("unknown_command", `The fake Orca has no answer for: ${argv.join(" ")}`)))();
