export const OWLGATE_OPENCODE_PLUGIN_FILENAME = "owlgate-guidance.js";
export const OWLGATE_OPENCODE_PLUGIN_MARKER = "// owlgate-guidance-plugin";

const BUILT_PLUGIN_SOURCE = `// owlgate-guidance-plugin:v1
// Managed by OwlGate (\`owlgate guidance\`). Do not edit by hand.
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

const PLUGIN_ID = "owlgate-guidance", PRIMER_KEY = "owlgate-guidance:primer", TURN_KEY = "owlgate-guidance:turn";
const REMIND_TIMEOUT_MS = 5000, MAX_SESSIONS = 256, WIN32_UNSAFE_CMD_CHARS_RE = /["&|<>^%!\\r\\n]/;
const boundedAdd = (s, v) => { s.delete(v); s.add(v); if (s.size > MAX_SESSIONS) s.delete(s.values().next().value); };
const boundedSet = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > MAX_SESSIONS) m.delete(m.keys().next().value); };
const isServe = () => Array.isArray(process.argv) && process.argv.includes("serve");
const normCmp = (p) => resolvePath(p).replace(/[\\\\/]+$/, "").toLowerCase();
const isSameOrInside = (c, b) => { if (!b) return false; const cn = normCmp(c), bn = normCmp(b); return cn === bn || cn.startsWith(bn + "\\\\") || cn.startsWith(bn + "/"); };
const buildChildEnv = (serve) => { if (!serve) return process.env; const n = { ...process.env }; delete n.OWLGATE_ACTIVE; delete n.ORCA_TERMINAL_HANDLE; return n; };

function findGitRoot(startDir) {
  if (!startDir) return null;
  const roots = [resolvePath(startDir)];
  try { const real = realpathSync(startDir); if (real !== roots[0]) roots.push(real); } catch {}
  for (const r of roots) {
    for (let dir = r; ; ) {
      try { if (existsSync(join(dir, ".git"))) return dir; } catch {}
      const parent = dirname(dir); if (parent === dir) break; dir = parent;
    }
  }
  return null;
}

const isUntrustedWinDir = (d, sCwd, wCwd) => Boolean(findGitRoot(d)) || (Boolean(sCwd) && isSameOrInside(d, sCwd)) || (Boolean(wCwd) && normCmp(d) === normCmp(wCwd));

function buildRemindInvocations(eventName, sessionCwd) {
  const baseArgs = ["remind", "--client", "opencode", "--event", eventName];
  const home = process.env.HOME?.trim() || process.env.USERPROFILE?.trim() || homedir();
  if (process.platform === "win32") {
    const comspec = process.env.ComSpec?.trim() || "cmd.exe", seen = new Set(), cands = [];
    let workCwd = ""; try { workCwd = process.cwd(); } catch {}
    const add = (p) => {
      if (!p || !isAbsolute(p)) return;
      const k = p.toLowerCase(); if (seen.has(k)) return;
      try { if (!existsSync(p)) return; } catch { return; }
      seen.add(k); cands.push(p);
    };
    const lad = process.env.LOCALAPPDATA?.trim(); if (lad) add(join(lad, "owlgate", "owlgate.cmd"));
    add(join(home, ".local", "bin", "owlgate.cmd"));
    for (const raw of (process.env.PATH || process.env.Path || "").split(delimiter)) {
      const dir = raw.trim().replace(/^"+|"+$/g, "");
      if (!dir || !isAbsolute(dir) || isUntrustedWinDir(dir, sessionCwd, workCwd)) continue;
      for (const name of ["owlgate.exe", "owlgate.cmd", "owlgate.bat"]) add(join(dir, name));
    }
    const out = [];
    for (const c of cands) {
      const safeCwd = dirname(c);
      if (c.toLowerCase().endsWith(".exe")) { out.push({ file: c, args: baseArgs, cwd: safeCwd, verbatim: false }); continue; }
      if (!WIN32_UNSAFE_CMD_CHARS_RE.test(c)) out.push({ file: comspec, args: ["/d", "/s", "/c", '""' + c + '" ' + baseArgs.join(" ") + '"'], cwd: safeCwd, verbatim: true });
    }
    return out;
  }
  const out = [{ file: "owlgate", args: baseArgs, cwd: undefined, verbatim: false }];
  const localShim = join(home, ".local", "bin", "owlgate");
  try { if (existsSync(localShim)) out.push({ file: localShim, args: baseArgs, cwd: undefined, verbatim: false }); } catch {}
  return out;
}

function parseRemindStdout(stdout) {
  const t = typeof stdout === "string" ? stdout.trim() : "";
  if (!t) return { ok: true, text: null, disabled: false };
  try {
    const p = JSON.parse(t);
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: true, text: null, disabled: false };
    return { ok: true, text: typeof p.text === "string" && p.text.trim() ? p.text.trim() : null, disabled: p.disabled === true };
  } catch { return { ok: false, text: null, disabled: false }; }
}

function execRemindOnce(inv, stdinJson, env) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    try {
      const child = execFile(inv.file, inv.args, {
        timeout: REMIND_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true, env,
        ...(inv.cwd ? { cwd: inv.cwd } : {}), ...(inv.verbatim ? { windowsVerbatimArguments: true } : {}),
      }, (err, stdout) => {
        if (err) {
          const code = err && typeof err.code === "string" ? err.code : "";
          done({ ok: false, retryable: code === "ENOENT" || code === "EINVAL" || code === "EACCES" || process.platform === "win32", stdout: "" });
        } else done({ ok: true, retryable: false, stdout: typeof stdout === "string" ? stdout : "" });
      });
      if (child.stdin) { child.stdin.on("error", () => {}); child.stdin.end(stdinJson); }
    } catch (err) {
      const code = err && typeof err.code === "string" ? err.code : "";
      done({ ok: false, retryable: code === "ENOENT" || code === "EINVAL" || code === "EACCES", stdout: "" });
    }
  });
}

async function runRemind(eventName, payload, serveMode) {
  if (!serveMode && process.env.OWLGATE_ACTIVE === "1") return { ok: true, text: null, disabled: false };
  const stdinJson = JSON.stringify(payload) + "\\n", env = buildChildEnv(serveMode);
  for (const inv of buildRemindInvocations(eventName, typeof payload?.cwd === "string" ? payload.cwd : "")) {
    const res = await execRemindOnce(inv, stdinJson, env);
    if (res.ok) return parseRemindStdout(res.stdout);
    if (!res.retryable) break;
  }
  return { ok: false, text: null, disabled: false };
}

async function runSessionPromptReminds(opts) {
  const { cwd, sessionID, promptText, serveMode, primed, compacted, isDisposed, onDisabled } = opts;
  const wasCompacted = compacted.has(sessionID);
  let primerRes = { ok: true, text: null, disabled: false };
  if (!primed.has(sessionID) || wasCompacted) {
    primerRes = await runRemind("session_start", { cwd, session_id: sessionID, source: wasCompacted ? "compact" : "startup", prompt: promptText }, serveMode);
    if (isDisposed()) return null;
    if (primerRes.disabled) { await onDisabled(sessionID); return null; }
    if (primerRes.ok) { boundedAdd(primed, sessionID); compacted.delete(sessionID); }
  }
  const turnRes = await runRemind("turn_start", { cwd, session_id: sessionID, prompt: promptText }, serveMode);
  if (isDisposed()) return null;
  if (turnRes.disabled) { await onDisabled(sessionID); return null; }
  return { primerRes, turnRes };
}

const extractPromptText = (parts) => Array.isArray(parts) ? parts.filter((p) => p && p.type === "text" && p.synthetic !== true && typeof p.text === "string" && p.text).map((p) => p.text).join("\\n") : "";
const isOpenCode2Tui = (ctx) => typeof ctx?.ui?.router?.current === "function" && typeof ctx?.data?.listen === "function";

async function setupOpenCode2Guidance(ctx) {
  const noop = async () => {};
  try {
    if (!ctx || typeof ctx.session?.hook !== "function" || isOpenCode2Tui(ctx)) return noop;
    let disposed = false;
    const serveMode = isServe(), primed = new Set(), compacted = new Set(), activePrimer = new Set(), activeTurn = new Set(), pending = new Map();
    const hasPut = typeof ctx.session?.instructions?.entry?.put === "function", hasRemove = typeof ctx.session?.instructions?.entry?.remove === "function";
    const removeKey = async (sessionID, key, set) => { set.delete(sessionID); if (hasRemove) try { await ctx.session.instructions.entry.remove({ sessionID, key }); } catch {} };
    const clearAll = async (sid) => { primed.delete(sid); pending.delete(sid); await removeKey(sid, PRIMER_KEY, activePrimer); await removeKey(sid, TURN_KEY, activeTurn); };
    const forget = (sid) => { primed.delete(sid); compacted.delete(sid); activePrimer.delete(sid); activeTurn.delete(sid); pending.delete(sid); };

    const promptReg = await ctx.session.hook("prompt", async (event) => {
      if (disposed || (!serveMode && process.env.OWLGATE_ACTIVE === "1")) return;
      const sessionID = typeof event?.sessionID === "string" ? event.sessionID : "";
      if (!sessionID) return;
      let session = null;
      if (typeof ctx.session?.get === "function") try { const r = await ctx.session.get({ sessionID }); session = r && typeof r.id === "string" ? r : (r?.data ?? null); } catch {}
      if (session?.parentID) return;
      const cwd = session?.location?.directory || session?.directory || session?.worktree || "";
      if (!cwd) return;
      const res = await runSessionPromptReminds({ cwd, sessionID, promptText: typeof event?.prompt?.text === "string" ? event.prompt.text : "", serveMode, primed, compacted, isDisposed: () => disposed, onDisabled: clearAll });
      if (!res) return;
      if (hasPut) {
        if (res.primerRes.text) try { await ctx.session.instructions.entry.put({ sessionID, key: PRIMER_KEY, value: res.primerRes.text }); boundedAdd(activePrimer, sessionID); } catch {}
        if (res.turnRes.text) try { await ctx.session.instructions.entry.put({ sessionID, key: TURN_KEY, value: res.turnRes.text }); boundedAdd(activeTurn, sessionID); } catch {}
        else await removeKey(sessionID, TURN_KEY, activeTurn);
      } else {
        const combined = [res.primerRes.text, res.turnRes.text].filter(Boolean).join("\\n\\n");
        if (combined) boundedSet(pending, sessionID, combined); else pending.delete(sessionID);
      }
    });

    let compReg = null, ctxReg = null;
    try { compReg = await ctx.session.hook("compaction", (e) => { if (!disposed && typeof e?.sessionID === "string" && e.sessionID) boundedAdd(compacted, e.sessionID); }); } catch {}
    if (!hasPut) {
      try {
        ctxReg = await ctx.session.hook("context", (e) => {
          if (disposed || typeof e?.sessionID !== "string" || !e.sessionID) return;
          const p = pending.get(e.sessionID); if (!p) return;
          pending.delete(e.sessionID);
          if (Array.isArray(e.system)) e.system.push({ type: "text", text: p });
        });
      } catch {}
    }

    const controller = new AbortController();
    let consuming = Promise.resolve();
    if (typeof ctx.event?.subscribe === "function") {
      consuming = (async () => {
        try {
          for await (const inp of ctx.event.subscribe({ signal: controller.signal })) {
            if (controller.signal.aborted || disposed) break;
            const type = typeof inp?.type === "string" ? inp.type : "", sid = typeof inp?.data?.sessionID === "string" ? inp.data.sessionID : (typeof inp?.data?.id === "string" ? inp.data.id : "");
            if (!sid) continue;
            if (type === "session.compacted") boundedAdd(compacted, sid);
            else if (type === "session.deleted" || type === "session.archived") forget(sid);
          }
        } catch {}
      })();
    }

    return async () => {
      if (disposed) return; disposed = true;
      try { controller.abort(); } catch {}
      if (hasRemove) await Promise.allSettled([...Array.from(activePrimer, (s) => removeKey(s, PRIMER_KEY, activePrimer)), ...Array.from(activeTurn, (s) => removeKey(s, TURN_KEY, activeTurn))]);
      for (const r of [promptReg, compReg, ctxReg]) try { await r?.dispose?.(); } catch {}
      try { await consuming; } catch {}
      primed.clear(); compacted.clear(); activePrimer.clear(); activeTurn.clear(); pending.clear();
    };
  } catch { return noop; }
}

async function isV1ChildSession(client, sessionID) {
  if (!client?.session) return false;
  if (typeof client.session.get === "function") {
    for (const arg of [{ path: { id: sessionID } }, { sessionID }]) {
      try { const raw = await client.session.get(arg), rec = raw && typeof raw.id === "string" ? raw : (raw?.data ?? null); if (rec?.id === sessionID) return Boolean(rec.parentID); } catch {}
    }
  }
  if (typeof client.session.list === "function") {
    try { const raw = await client.session.list({}), list = Array.isArray(raw) ? raw : (Array.isArray(raw?.data) ? raw.data : []), rec = list.find((s) => s?.id === sessionID); if (rec) return Boolean(rec.parentID); } catch {}
  }
  return false;
}

async function OwlgateGuidanceV1Plugin(input) {
  const cwd = input?.worktree || input?.directory || "", client = input?.client, serveMode = isServe();
  const primed = new Set(), compacted = new Set(), pending = new Map();
  let disposed = false;
  return {
    "chat.message": async (msgInput, output) => {
      if (disposed || !cwd || (!serveMode && process.env.OWLGATE_ACTIVE === "1")) return;
      const sessionID = typeof msgInput?.sessionID === "string" ? msgInput.sessionID : "";
      if (!sessionID || (await isV1ChildSession(client, sessionID)) || disposed) return;
      const res = await runSessionPromptReminds({ cwd, sessionID, promptText: extractPromptText(output?.parts), serveMode, primed, compacted, isDisposed: () => disposed, onDisabled: async (s) => { primed.delete(s); pending.delete(s); } });
      if (!res) return;
      const combined = [res.primerRes.text, res.turnRes.text].filter(Boolean).join("\\n\\n");
      if (combined) boundedSet(pending, sessionID, combined); else pending.delete(sessionID);
    },
    "experimental.chat.system.transform": async (tInput, output) => {
      if (disposed || typeof tInput?.sessionID !== "string" || !tInput.sessionID) return;
      const p = pending.get(tInput.sessionID); if (!p) return;
      pending.delete(tInput.sessionID);
      if (Array.isArray(output?.system)) output.system.push(p);
    },
    "experimental.session.compacting": async (cInput) => { if (!disposed && typeof cInput?.sessionID === "string" && cInput.sessionID) boundedAdd(compacted, cInput.sessionID); },
    dispose: async () => { disposed = true; primed.clear(); compacted.clear(); pending.clear(); },
  };
}

export default process.env.ORCA_OPENCODE_PLUGIN_API === "v1"
  ? OwlgateGuidanceV1Plugin
  : { id: PLUGIN_ID, server: OwlgateGuidanceV1Plugin, setup: setupOpenCode2Guidance };
`;

export const buildOpenCodeGuidancePluginSource = (): string => BUILT_PLUGIN_SOURCE;
export function inspectOpenCodePluginSource(raw: string): { readonly installed: boolean; readonly owned: boolean } {
  const normalized = raw.replace(/\r\n/g, "\n"), owned = normalized.includes(OWLGATE_OPENCODE_PLUGIN_MARKER);
  return { owned, installed: owned && normalized === BUILT_PLUGIN_SOURCE };
}
