export const OWLGATE_PI_EXTENSION_FILENAME = "owlgate-guidance.js";
export const OWLGATE_PI_EXTENSION_MARKER = "// owlgate-guidance-pi-extension";

const BUILT_EXTENSION_SOURCE = `// owlgate-guidance-pi-extension:v1
// Managed by OwlGate (\`owlgate guidance\`). Do not edit by hand.
import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

const PRIMER_SECTION_KEY = "owlgate_guidance_primer", TURN_SECTION_KEY = "owlgate_guidance_turn";
const REMIND_TIMEOUT_MS = 5000, MAX_SESSIONS = 256, WIN32_UNSAFE_CMD_CHARS_RE = /["&|<>^%!\\r\\n]/;
const boundedAdd = (s, v) => { s.delete(v); s.add(v); if (s.size > MAX_SESSIONS) s.delete(s.values().next().value); };
const boundedSet = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > MAX_SESSIONS) m.delete(m.keys().next().value); };
const normCmp = (p) => resolvePath(p).replace(/[\\\\/]+$/, "").toLowerCase();
const isSameOrInside = (c, b) => { if (!b) return false; const cn = normCmp(c), bn = normCmp(b); return cn === bn || cn.startsWith(bn + "\\\\") || cn.startsWith(bn + "/"); };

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
  const baseArgs = ["remind", "--client", "pi", "--event", eventName];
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
  if (!t) return { ok: true, text: null, disabled: false, suppressed: false };
  try {
    const p = JSON.parse(t);
    if (!p || typeof p !== "object" || Array.isArray(p)) return { ok: true, text: null, disabled: false, suppressed: false };
    return {
      ok: true,
      text: typeof p.text === "string" && p.text.trim() ? p.text.trim() : null,
      disabled: p.disabled === true,
      suppressed: p.suppressed === true,
    };
  } catch { return { ok: false, text: null, disabled: false, suppressed: false }; }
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

async function runRemind(eventName, payload) {
  if (process.env.OWLGATE_ACTIVE === "1") return { ok: true, text: null, disabled: false, suppressed: true };
  const stdinJson = JSON.stringify(payload) + "\\n";
  for (const inv of buildRemindInvocations(eventName, typeof payload?.cwd === "string" ? payload.cwd : "")) {
    const res = await execRemindOnce(inv, stdinJson, process.env);
    if (res.ok) return parseRemindStdout(res.stdout);
    if (!res.retryable) break;
  }
  return { ok: false, text: null, disabled: false, suppressed: false };
}

function resolveSessionCwd(ctx) {
  const fromCtx = typeof ctx?.cwd === "string" && ctx.cwd.trim() ? ctx.cwd.trim() : "";
  if (fromCtx) return fromCtx;
  try {
    const fromSm = typeof ctx?.sessionManager?.getCwd === "function" ? ctx.sessionManager.getCwd() : "";
    if (typeof fromSm === "string" && fromSm.trim()) return fromSm.trim();
  } catch {}
  return "";
}

function resolveSessionId(ctx, cwd) {
  try {
    const sid = typeof ctx?.sessionManager?.getSessionId === "function" ? ctx.sessionManager.getSessionId() : "";
    if (typeof sid === "string" && sid.trim()) return sid.trim();
  } catch {}
  return cwd || "default";
}

function clearSections(event) {
  const sections = event?.systemPromptOptions?.sections;
  if (sections && typeof sections === "object" && !Array.isArray(sections)) {
    delete sections[PRIMER_SECTION_KEY];
    delete sections[TURN_SECTION_KEY];
  }
}

export default function owlgateGuidanceExtension(pi) {
  if (!pi || typeof pi.on !== "function") return;
  const primed = new Set(), compacted = new Set(), activePrimer = new Map();
  const forget = (sid) => { primed.delete(sid); compacted.delete(sid); activePrimer.delete(sid); };

  pi.on("session_compact", (_event, ctx) => {
    const sid = resolveSessionId(ctx, resolveSessionCwd(ctx));
    boundedAdd(compacted, sid);
  });

  pi.on("session_shutdown", (_event, ctx) => {
    forget(resolveSessionId(ctx, resolveSessionCwd(ctx)));
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (process.env.OWLGATE_ACTIVE === "1") { clearSections(event); return; }
    if (typeof event?.messageType === "string" && event.messageType !== "user") return;
    const cwd = resolveSessionCwd(ctx);
    if (!cwd) return;
    const sessionId = resolveSessionId(ctx, cwd);
    const promptText = typeof event?.prompt === "string" ? event.prompt : "";
    const wasCompacted = compacted.has(sessionId);

    let primerRes = { ok: true, text: null, disabled: false, suppressed: false };
    if (!primed.has(sessionId) || wasCompacted) {
      primerRes = await runRemind("session_start", { cwd, session_id: sessionId, source: wasCompacted ? "compact" : "startup", prompt: promptText });
      if (primerRes.disabled) { forget(sessionId); clearSections(event); return; }
      if (primerRes.suppressed) { clearSections(event); return; }
      if (primerRes.ok) {
        boundedAdd(primed, sessionId);
        compacted.delete(sessionId);
        if (primerRes.text) boundedSet(activePrimer, sessionId, primerRes.text);
        else activePrimer.delete(sessionId);
      }
    }

    const turnRes = await runRemind("turn_start", { cwd, session_id: sessionId, prompt: promptText });
    if (turnRes.disabled) { forget(sessionId); clearSections(event); return; }
    if (turnRes.suppressed) { clearSections(event); return; }

    const sections = event?.systemPromptOptions?.sections;
    if (sections && typeof sections === "object" && !Array.isArray(sections)) {
      const primerText = activePrimer.get(sessionId);
      if (primerText) sections[PRIMER_SECTION_KEY] = primerText;
      else delete sections[PRIMER_SECTION_KEY];
      if (turnRes.text) sections[TURN_SECTION_KEY] = turnRes.text;
      else delete sections[TURN_SECTION_KEY];
      return;
    }

    const combined = [primerRes.text, turnRes.text].filter(Boolean).join("\\n\\n");
    if (!combined) return;
    const basePrompt = typeof event?.systemPrompt === "string" ? event.systemPrompt : "";
    return { systemPrompt: basePrompt ? basePrompt + "\\n\\n" + combined : combined };
  });
}
`;

export const buildPiGuidanceExtensionSource = (): string => BUILT_EXTENSION_SOURCE;
export function inspectPiExtensionSource(raw: string): { readonly installed: boolean; readonly owned: boolean } {
  const normalized = raw.replace(/\r\n/g, "\n"), owned = normalized.includes(OWLGATE_PI_EXTENSION_MARKER);
  return { owned, installed: owned && normalized === BUILT_EXTENSION_SOURCE };
}
