export interface RemindRuntimeTemplateOptions {
  readonly client: "opencode" | "pi";
  readonly withServeMode: boolean;
  readonly withSuppressed: boolean;
}

export function buildGuidanceRemindRuntimeSource(opts: RemindRuntimeTemplateOptions): string {
  const emptyRes = opts.withSuppressed
    ? "{ ok: true, text: null, disabled: false, suppressed: false }"
    : "{ ok: true, text: null, disabled: false }";
  const failRes = opts.withSuppressed
    ? "{ ok: false, text: null, disabled: false, suppressed: false }"
    : "{ ok: false, text: null, disabled: false }";
  const parseFields = opts.withSuppressed
    ? "ok: true, text: typeof p.text === \"string\" && p.text.trim() ? p.text.trim() : null, disabled: p.disabled === true, suppressed: p.suppressed === true"
    : "ok: true, text: typeof p.text === \"string\" && p.text.trim() ? p.text.trim() : null, disabled: p.disabled === true";
  const serveHelpers = opts.withServeMode
    ? `const isServe = () => Array.isArray(process.argv) && process.argv.includes("serve");
const buildChildEnv = (serve) => { if (!serve) return process.env; const n = { ...process.env }; delete n.OWLGATE_ACTIVE; delete n.ORCA_TERMINAL_HANDLE; delete n.ORCA_AGENT_SESSION_ID; return n; };`
    : "";
  const runRemindFn = opts.withServeMode
    ? `async function runRemind(eventName, payload, serveMode) {
  if (!serveMode && process.env.OWLGATE_ACTIVE === "1") return ${emptyRes};
  const stdinJson = JSON.stringify(payload) + "\\n", env = buildChildEnv(serveMode);
  for (const inv of buildRemindInvocations(eventName, typeof payload?.cwd === "string" ? payload.cwd : "")) {
    const res = await execRemindOnce(inv, stdinJson, env);
    if (res.ok) return parseRemindStdout(res.stdout);
    if (!res.retryable) break;
  }
  return ${failRes};
}`
    : `async function runRemind(eventName, payload) {
  if (process.env.OWLGATE_ACTIVE === "1") return { ok: true, text: null, disabled: false, suppressed: true };
  const stdinJson = JSON.stringify(payload) + "\\n";
  for (const inv of buildRemindInvocations(eventName, typeof payload?.cwd === "string" ? payload.cwd : "")) {
    const res = await execRemindOnce(inv, stdinJson, process.env);
    if (res.ok) return parseRemindStdout(res.stdout);
    if (!res.retryable) break;
  }
  return ${failRes};
}`;

  return `import { execFile } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve as resolvePath } from "node:path";

const REMIND_TIMEOUT_MS = 5000, MAX_SESSIONS = 256, WIN32_UNSAFE_CMD_CHARS_RE = /["&|<>^%!\\r\\n]/;
const boundedAdd = (s, v) => { s.delete(v); s.add(v); if (s.size > MAX_SESSIONS) s.delete(s.values().next().value); };
const boundedSet = (m, k, v) => { m.delete(k); m.set(k, v); if (m.size > MAX_SESSIONS) m.delete(m.keys().next().value); };
const normCmp = (p) => resolvePath(p).replace(/[\\\\/]+$/, "").toLowerCase();
const isSameOrInside = (c, b) => { if (!b) return false; const cn = normCmp(c), bn = normCmp(b); return cn === bn || cn.startsWith(bn + "\\\\") || cn.startsWith(bn + "/"); };
${serveHelpers}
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
  const baseArgs = ["remind", "--client", "${opts.client}", "--event", eventName];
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
  if (!t) return ${emptyRes};
  try {
    const p = JSON.parse(t);
    if (!p || typeof p !== "object" || Array.isArray(p)) return ${emptyRes};
    return { ${parseFields} };
  } catch { return ${failRes}; }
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

${runRemindFn}`;
}
