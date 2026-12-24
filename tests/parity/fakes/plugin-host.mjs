// Runs one plugin worker bundle the way Orca does, and takes panel requests over the parent's IPC channel.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { closeTerminal, createTerminal, isOpen, readTerminal, sendTerminal } from "./terminals.mjs";

const box = process.env.PARITY_BOX, [bundle, terminalApi] = process.argv.slice(2);
const handlers = new Map(), hooks = new Map(), events = new Map(), storage = new Map(), posted = new Map(), hostCalls = [];
const script = () => JSON.parse(readFileSync(join(box, "orca.json"), "utf8"));
const missing = (id) => Object.assign(new Error("Terminal not found"), { code: "terminal_not_found", id });

const rows = (key) => Object.entries(script().hosts).flatMap(([name, h]) => (h[key] ?? []).map((row) => ({ ...row, hostId: name === "local" ? "local" : (h.runtimeId ?? `runtime-${name}`) })));
const methods = {
  "workspace.list": () => ({ workspaces: rows("worktrees") }),
  "project.list": () => ({ projects: rows("projects") }),
  "workspace.readContext": () => { const first = script().hosts.local.worktrees?.[0]; return first ? { workspaceId: first.id, branch: first.branch, displayName: first.displayName, terminals: [] } : null; },
  "agent.listSessions": () => ({ sessions: [] }),
  "agents.list": () => ({ agents: script().hosts.local.worktreeAgents ?? [] }),
  "workspace.open": () => ({ ok: true }), "editor.open": () => ({ ok: true }), "statusBar.update": () => ({ ok: true }), "notifications.show": () => ({ ok: true }),
  "terminal.focus": () => ({ focused: true }), "agent.resume": () => ({ terminalId: "term_resumed" }),
  ...(terminalApi === "host-terminals" ? {
    "terminal.create": ({ workspaceId, title, command }) => {
      const [name] = Object.entries(script().hosts).find(([, h]) => (h.worktrees ?? []).some((w) => w.id === workspaceId)) ?? [];
      if (!name) throw missing(workspaceId);
      return { terminalId: createTerminal(box, name, { title, command }) };
    },
    "terminal.read": ({ terminalId, maxLines = 2000 }) => { if (!isOpen(box, terminalId)) throw missing(terminalId); const lines = readTerminal(box, terminalId); return { lines: lines.slice(-maxLines), truncated: lines.length > maxLines }; },
    "terminal.sendText": ({ terminalId, text }) => { if (!sendTerminal(box, terminalId, text)) throw missing(terminalId); return { accepted: true }; },
    "terminal.close": ({ terminalId }) => ({ closed: closeTerminal(box, terminalId) }),
    "terminal.list": () => ({ terminals: [] }),
  } : {}),
};

const plugin = await import(pathToFileURL(bundle).href);
plugin.default({
  api: { major: 1, minor: 99 },
  log() {},
  host: {
    has: (method) => Object.hasOwn(methods, method),
    call: async (method, params) => {
      hostCalls.push({ method, params: params ?? {} });
      if (!Object.hasOwn(methods, method)) throw Object.assign(new Error("method_not_found"), { code: "method_not_found" });
      return methods[method](params ?? {});
    },
  },
  panels: { handle: (method, fn) => handlers.set(method, fn), post: (event, payload) => posted.set(event, payload) },
  hooks: { on: (event, fn) => hooks.set(event, fn) },
  events: { on: (event, fn) => { events.set(event, fn); } },
  storage: { get: async (key) => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, structuredClone(value)); }, keys: async () => [...storage.keys()], delete: async (key) => { storage.delete(key); } },
});

const actions = {
  rpc: async ({ method, request }) => { if (!handlers.has(method)) throw new Error(`No handler for ${method}`); return handlers.get(method)(request); },
  hook: ({ event }) => hooks.get("agent.tool.before")(event),
  event: ({ name, payload }) => events.get(name)?.(payload),
  state: () => ({ handlers: [...handlers.keys()].sort(), storage: Object.fromEntries([...storage].sort()), posted: Object.fromEntries([...posted].sort()), hostCalls }),
  stop: async () => { await plugin.deactivate(); return actions.state(); },
};
process.on("message", async ({ id, action, ...input }) => {
  let reply;
  try { reply = { id, value: await actions[action](input) ?? null }; } catch (error) { reply = { id, error: error instanceof Error ? error.message : String(error) }; }
  process.send(reply, () => { if (action === "stop") process.disconnect(); });
});
process.send({ id: "ready" });
