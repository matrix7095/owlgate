import type { PolicyEvent } from "./policy.js";

export interface HookCommandMatch { readonly event: PolicyEvent; readonly matched: "git push" | "gh pr create" | "gh pr merge"; }

function scanShell(input: string, mode: "segments" | "tokens"): string[] {
  const out: string[] = [], keepQuote = mode === "segments";
  let cur = "", inSingle = false, inDouble = false, escaped = false;
  const flush = () => { if (keepQuote || cur.length > 0) { out.push(cur); cur = ""; } };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (escaped) { if (keepQuote || ch !== "\n") cur += ch; escaped = false; }
    else if (ch === "\\" && !inSingle && (!inDouble || /["\\$`\n]/.test(input[i + 1] ?? ""))) { escaped = true; if (keepQuote) cur += ch; }
    else if (ch === "'" && !inDouble) { inSingle = !inSingle; if (keepQuote) cur += ch; }
    else if (ch === '"' && !inSingle) { inDouble = !inDouble; if (keepQuote) cur += ch; }
    else if (!inSingle && !inDouble) {
      if (keepQuote && (ch === ";" || ch === "\n" || ch === "|" || (ch === "&" && !/[<>]/.test(input[i - 1] ?? "") && input[i + 1] !== ">"))) {
        flush();
        if ((ch === "|" || ch === "&") && input[i + 1] === ch) i += 1;
      } else if (!keepQuote && /\s/.test(ch)) flush();
      else cur += ch;
    } else cur += ch;
  }
  if (keepQuote ? cur.trim().length > 0 : cur.length > 0) out.push(cur);
  return out;
}

const basenameOf = (token: string): string => { const n = token.replace(/\\/g, "/"); return n.slice(n.lastIndexOf("/") + 1).toLowerCase(); };
const GIT_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const GH_VALUE_FLAGS = new Set(["-R", "--repo", "--hostname"]);
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

function skipCommandFlags(tokens: readonly string[], start: number, valueFlags: ReadonlySet<string>, consumeDoubleDash: boolean): number {
  let i = start;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (tok === "--") return consumeDoubleDash ? i + 1 : i;
    if (valueFlags.has(tok)) i += 2; else if (tok.startsWith("-")) i += 1; else break;
  }
  return i;
}

const WRAPPER_RE = /^(?:env|command|exec|nohup|time|sudo|then|do|else)$/;
const SHELL_RE = /^(?:(?:ba|z|da)?sh|pwsh|powershell)(?:\.exe)?$/;

/** Splits a shell line into simple commands as unquoted tokens, without wrappers such as `env` or `bash -c`. */
function simpleCommands(command: string): string[][] {
  return scanShell(command, "segments").flatMap((segment) => {
    const trimmed = segment.replace(/^[({\s]+/, "").replace(/[)}\s]+$/, "");
    if (!trimmed || trimmed.startsWith("#")) return [];
    const tokens = scanShell(trimmed, "tokens");
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i]!;
      if (ENV_ASSIGN_RE.test(tok)) i += 1;
      else if (WRAPPER_RE.test(basenameOf(tok))) {
        i += 1;
        while (i < tokens.length && (tokens[i]!.startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]!))) i += 1;
      } else break;
    }
    const rest = tokens.slice(i);
    if (rest.length === 0) return [];
    const script = SHELL_RE.test(basenameOf(rest[0]!)) ? rest[rest.findIndex((t) => /^-(?:\w*c|command)$/i.test(t)) + 1] : undefined;
    return script !== undefined && script !== rest[0] ? simpleCommands(script) : [rest];
  });
}

function matchTokens(tokens: readonly string[]): HookCommandMatch | null {
  const cmd = basenameOf(tokens[0]!);
  if (cmd === "git" || cmd === "git.exe") {
    const i = skipCommandFlags(tokens, 1, GIT_VALUE_FLAGS, true);
    return tokens[i]?.toLowerCase() === "push" ? { event: "push", matched: "git push" } : null;
  }
  if (cmd === "gh" || cmd === "gh.exe") {
    let i = skipCommandFlags(tokens, 1, GH_VALUE_FLAGS, false);
    if (tokens[i++]?.toLowerCase() !== "pr") return null;
    i = skipCommandFlags(tokens, i, GH_VALUE_FLAGS, false);
    const sub = tokens[i]?.toLowerCase();
    return sub === "create" ? { event: "pr_create", matched: "gh pr create" } : sub === "merge" ? { event: "pr_merge", matched: "gh pr merge" } : null;
  }
  return null;
}

export function matchGatedShellCommand(command: string): HookCommandMatch | null {
  for (const tokens of simpleCommands(command)) { const hit = matchTokens(tokens); if (hit) return hit; }
  return null;
}

/** `current` means the push targets the branch checked out in `dirs`, applied in order to the caller's directory. */
export interface ForcePushTarget { readonly dirs: readonly string[]; readonly branch: "default" | "current"; }

const PUSH_VALUE_FLAGS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const REDIRECT_RE = /^(?:\d*|&)(?:>>?|<)&?/;
const DEFAULT_REFS = ["refs/heads/main", "refs/heads/master"];

function forcePushBranch(rawArgs: readonly string[]): ForcePushTarget["branch"] | null {
  const args: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const redirect = REDIRECT_RE.exec(rawArgs[i]!);
    if (!redirect) args.push(rawArgs[i]!.replace(/[<>].*$/, ""));
    else if (redirect[0] === rawArgs[i]) i += 1;
  }
  let force = false, everyBranch = false, optionsEnded = false;
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (optionsEnded || !arg.startsWith("-")) positionals.push(arg);
    else if (arg === "--") optionsEnded = true;
    else if (PUSH_VALUE_FLAGS.has(arg)) i += 1;
    else if (arg === "--mirror") force = everyBranch = true;
    else if (arg === "--all" || arg === "--branches") everyBranch = true;
    else if (/^(?:--force(?:-with-lease(?:=.*)?)?|-[quvnd46]*f[quvnd46]*)$/.test(arg)) force = true;
  }
  if (force && everyBranch) return "default";
  const refspecs = positionals.slice(1);
  if (refspecs.length === 0) return force ? "current" : null;
  let current = false;
  for (const refspec of refspecs) {
    if (!force && !refspec.startsWith("+")) continue;
    const [src = "", dst = src] = refspec.replace(/^\+/, "").split(":");
    if (dst === "HEAD" || dst === "@") { current = true; continue; }
    const ref = dst.startsWith("refs/") ? dst : `refs/heads/${dst.replace(/^heads\//, "")}`;
    const star = ref.indexOf("*");
    if ((src === "" && dst === "") || DEFAULT_REFS.some((r) => (star < 0 ? r === ref : r.startsWith(ref.slice(0, star))))) return "default";
  }
  return current ? "current" : null;
}

/** Finds the pushes in a shell line that would force-update main/master or the branch that is checked out. */
export function findForcePushTargets(command: string): ForcePushTarget[] {
  const out: ForcePushTarget[] = [], cwd: string[] = [];
  for (const tokens of simpleCommands(command)) {
    if (tokens[0] === "cd" && tokens[1]) cwd.push(tokens[1]);
    if (matchTokens(tokens)?.event !== "push") continue;
    const at = skipCommandFlags(tokens, 1, GIT_VALUE_FLAGS, true), dirs = [...cwd];
    for (let i = 1; i < at; i += 1) {
      const tok = tokens[i]!;
      if (tok === "-C" || tok === "--git-dir") dirs.push(tokens[i += 1]!);
      else if (tok.startsWith("--git-dir=")) dirs.push(tok.slice("--git-dir=".length));
      else if (GIT_VALUE_FLAGS.has(tok)) i += 1;
    }
    const branch = forcePushBranch(tokens.slice(at + 1));
    if (branch) out.push({ dirs, branch });
  }
  return out;
}
