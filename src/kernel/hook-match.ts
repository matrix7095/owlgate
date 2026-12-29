import type { PolicyEvent } from "./policy.js";

export interface HookCommandMatch {
  readonly event: PolicyEvent; readonly matched: "git push" | "gh pr create" | "gh pr merge";
  /** The directory changes before the command, applied in order to the caller's directory. */
  readonly dirs: readonly string[];
}

const DOUBLE_QUOTE_ESCAPES = /["\\$`\n]/;

/** True where a backslash takes the next character with it. */
const isEscape = (ch: string, next: string, quote: string): boolean => ch === "\\" && quote !== "'" && (!quote || DOUBLE_QUOTE_ESCAPES.test(next));

function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = "", quote = "";
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!, next = input[i + 1] ?? "";
    if (isEscape(ch, next, quote)) { if (next !== "\n") cur += next; i += 1; }
    else if (quote ? ch === quote : ch === "'" || ch === '"') quote = quote ? "" : ch;
    else if (!quote && /\s/.test(ch)) { if (cur) out.push(cur); cur = ""; }
    else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

const HEREDOC_RE = /(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/y;
// The word must stand alone: `cat > run.sh <<EOF` only writes a file.
const HEREDOC_SHELL_RE = /(?<![\w.-])(?:(?:ba|z|da)?sh|ssh|pwsh|powershell)(?![\w.-])/;

function heredocTagAt(input: string, at: number): { readonly text: string; readonly tag: string } | null {
  HEREDOC_RE.lastIndex = at;
  const hit = input[at] === "<" ? HEREDOC_RE.exec(input) : null;
  return hit && { text: hit[0], tag: hit[2]! };
}

/** Reads the heredoc body that starts at `start`. `end` is the last index of its closing line, or of the input. */
function heredocBody(input: string, start: number, tag: string): { readonly text: string; readonly end: number } {
  for (let at = start; at < input.length;) {
    const newline = input.indexOf("\n", at), lineEnd = newline < 0 ? input.length : newline;
    if (input.slice(at, lineEnd).trim() === tag) return { text: input.slice(start, at), end: lineEnd - 1 };
    at = lineEnd + 1;
  }
  return { text: input.slice(start), end: input.length - 1 };
}

const startsComment = (input: string, at: number): boolean => input[at] === "#" && /[\s;&|()]/.test(input[at - 1] ?? "\n");
const lineEndFrom = (input: string, at: number): number => { const n = input.indexOf("\n", at); return n < 0 ? input.length : n; };

/** Index of the `)` that closes the `(` at `open`, or -1. */
function closingParen(input: string, open: number): number {
  let depth = 0, quote = "", tags: string[] = [];
  for (let i = open; i < input.length; i += 1) {
    const ch = input[i]!, heredoc = quote ? null : heredocTagAt(input, i);
    if (ch === "\\" && quote !== "'") i += 1;
    else if (quote) { if (ch === quote) quote = ""; }
    else if (ch === "'" || ch === '"') quote = ch;
    else if (startsComment(input, i)) i = lineEndFrom(input, i) - 1;
    else if (heredoc) { tags.push(heredoc.tag); i += heredoc.text.length - 1; }
    else if (ch === "\n") { for (const tag of tags) i = heredocBody(input, i + 1, tag).end; tags = []; }
    else if (ch === "(") depth += 1;
    else if (ch === ")" && (depth -= 1) === 0) return i;
  }
  return -1;
}

type ShellPart = { readonly kind: "command"; readonly text: string; readonly child: boolean } | { readonly kind: "script"; readonly text: string } | { readonly kind: "open" } | { readonly kind: "close" } | { readonly kind: "background" } | { readonly kind: "boundary" };

interface Splitter { readonly input: string; readonly out: ShellPart[]; cur: string; quote: string; unclosed: boolean; piped: boolean; lineStart: number; closedGroup: boolean; tags: { tag: string; index: number }[] }

function endCommand(s: Splitter, separator = ""): void {
  if (s.cur.trim()) s.out.push({ kind: "command", text: s.cur, child: s.piped || separator === "|" || separator === "&" });
  if (separator === "&") s.out.push({ kind: "background" });
  else if (separator === ";") s.out.push({ kind: "boundary" });
  s.closedGroup = false;
  s.piped = separator === "|";
  s.cur = "";
}

/** Takes `$(...)` or backquotes at `at` as a child script. Returns the last index, or -1 when none starts here. */
function takeSubstitution(s: Splitter, at: number): number {
  const { input } = s, backquote = input[at] === "`";
  if (s.quote === "'" || (!backquote && (s.unclosed || !input.startsWith("$(", at)))) return -1;
  const start = at + (backquote ? 1 : 2), end = backquote ? input.indexOf("`", start) : closingParen(input, at + 1);
  if (end >= 0) {
    s.out.push({ kind: "script", text: input.slice(start, end) });
    s.cur += "$()";
  } else s.unclosed ||= !backquote;
  return end;
}

/** Ends the line at `at` and takes the heredocs that it opened. Returns the last index. */
function endLine(s: Splitter, at: number): number {
  if (s.cur.trim() || s.closedGroup) endCommand(s, ";");
  const run = s.tags.length > 0 && HEREDOC_SHELL_RE.test(s.input.slice(s.lineStart, at));
  let end = at;
  for (const { tag, index } of s.tags) {
    const body = heredocBody(s.input, end + 1, tag);
    if (run) s.out[index] = { kind: "script", text: body.text };
    end = body.end;
  }
  s.tags = [];
  s.lineStart = end + 1;
  return end;
}

const isSeparator = (input: string, at: number): boolean =>
  input[at] === ";" || input[at] === "|" || (input[at] === "&" && !/[<>]/.test(input[at - 1] ?? "\n") && input[at + 1] !== ">");

/** `child` marks pipeline members and background commands, which run in a child shell. Splits a script at unquoted separators and subshell parentheses. `$(...)` bodies and heredocs that a shell reads become child scripts. */
function shellParts(input: string): ShellPart[] {
  const s: Splitter = { input, out: [], cur: "", quote: "", unclosed: false, piped: false, closedGroup: false, lineStart: 0, tags: [] };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!, next = input[i + 1] ?? "", heredoc = s.quote ? null : heredocTagAt(input, i), substituted = takeSubstitution(s, i);
    if (substituted >= 0) i = substituted;
    else if (isEscape(ch, next, s.quote)) { s.cur += ch + next; i += 1; }
    else if (s.quote || ch === "'" || ch === '"') { s.quote = !s.quote ? ch : ch === s.quote ? "" : s.quote; s.cur += ch; }
    else if (startsComment(input, i)) i = lineEndFrom(input, i) - 1;
    else if (heredoc) {
      // The body arrives later but runs in the directory of the command that reads it.
      s.tags.push({ tag: heredoc.tag, index: s.out.length });
      s.out.push({ kind: "script", text: "" });
      s.cur += heredoc.text; i += heredoc.text.length - 1;
    }
    else if (ch === "\n") i = endLine(s, i);
    else if (ch === "(" || ch === ")") { endCommand(s); s.closedGroup = ch === ")"; s.out.push({ kind: ch === "(" ? "open" : "close" }); }
    else if (isSeparator(input, i)) { endCommand(s, ch === next && ch !== ";" ? "" : ch); if (ch === next) i += 1; }
    else s.cur += ch;
  }
  endCommand(s);
  return s.out;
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

const PREFIX_RE = /^(?:env|command|builtin|exec|nohup|time|if|elif|while|until|then|do|else|!|\{)$/;
// These take values of their own, so the real command is the next git, gh or shell word, or a quoted script.
const RUNNER_RE = /^(?:sudo|timeout|nice|ionice|stdbuf|setsid|xargs|find|watch|coproc|ssh|trap|script)$/;
const SHELL_RE = /^(?:(?:ba|z|da)?sh|pwsh|powershell)(?:\.exe)?$/;
interface SimpleCommand { readonly tokens: readonly string[]; readonly dirs: readonly string[]; }

function stripPrefixes(tokens: readonly string[]): readonly string[] {
  let i = 0;
  while (i < tokens.length) {
    const name = basenameOf(tokens[i]!);
    if (ENV_ASSIGN_RE.test(tokens[i]!)) i += 1;
    else if (RUNNER_RE.test(name)) {
      const at = tokens.findIndex((t, j) => j > i && (/^(?:git|gh)(?:\.exe)?$/.test(basenameOf(t)) || SHELL_RE.test(basenameOf(t))));
      if (at < 0) break;
      i = at;
    } else if (PREFIX_RE.test(name)) {
      i += 1;
      while (i < tokens.length && (tokens[i]!.startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]!))) i += 1;
    } else break;
  }
  return tokens.slice(i);
}

/** Lists the simple commands of a script with the directory changes in effect for each. Child shells keep theirs to themselves. */
function simpleCommands(script: string, inherited: readonly string[] = []): SimpleCommand[] {
  type Location = { dirs: readonly string[]; previous: readonly string[] };
  const out: SimpleCommand[] = [], outer: Array<Location & { start: Location }> = [];
  let dirs = inherited, previous = inherited;
  // A trailing & backgrounds the entire AND/OR list, including earlier directory changes.
  let start: Location = { dirs, previous };
  for (const part of shellParts(script)) {
    if (part.kind === "open") {
      outer.push({ dirs, previous, start });
      start = { dirs, previous };
    } else if (part.kind === "close") ({ dirs, previous, start } = outer.pop() ?? { dirs, previous, start });
    else if (part.kind === "boundary") start = { dirs, previous };
    else if (part.kind === "background") ({ dirs, previous } = start);
    else if (part.kind === "script") out.push(...simpleCommands(part.text, dirs));
    else {
      const tokens = stripPrefixes(tokenize(part.text));
      if (tokens.length === 0) continue;
      const name = basenameOf(tokens[0]!);
      const scriptAt = SHELL_RE.test(name) ? tokens.findIndex((t) => /^-(?:\w*c|command)$/i.test(t)) + 1 : 0;
      if (scriptAt > 0) out.push(...simpleCommands(tokens[scriptAt] ?? "", dirs));
      else if (name === "eval") out.push(...simpleCommands(tokens.slice(1).join(" "), dirs));
      else if (RUNNER_RE.test(name)) out.push(...tokens.filter((t) => /\s/.test(t)).flatMap((t) => simpleCommands(t, dirs)));
      else if (name === "cd" || name === "pushd" || name === "popd") {
        const target = tokens.slice(1).find((t) => t === "-" || !t.startsWith("-")) ?? (name === "popd" ? "-" : "~");
        if (!part.child) [previous, dirs] = [dirs, target === "-" ? previous : [...dirs, target]];
      } else out.push({ tokens, dirs });
    }
  }
  return out;
}

function matchTokens(tokens: readonly string[]): Pick<HookCommandMatch, "event" | "matched"> | null {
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

/** Every push and pull request command of a shell line, in order. */
export function matchGatedShellCommands(command: string): HookCommandMatch[] {
  return simpleCommands(command).flatMap(({ tokens, dirs }) => {
    const hit = matchTokens(tokens);
    return hit ? [{ ...hit, dirs: commandDirs(tokens, dirs) }] : [];
  });
}

/** Where a git command runs: the shell's directory changes, then git's own `-C` and `--git-dir`. */
function commandDirs(tokens: readonly string[], cwd: readonly string[]): readonly string[] {
  if (!/^git(?:\.exe)?$/.test(basenameOf(tokens[0]!))) return cwd;
  const at = skipCommandFlags(tokens, 1, GIT_VALUE_FLAGS, true), dirs = [...cwd];
  let gitDir: string | undefined;
  for (let i = 1; i < at; i += 1) {
    const tok = tokens[i]!;
    if (tok === "-C") dirs.push(tokens[i += 1]!);
    else if (tok === "--git-dir") gitDir = tokens[i += 1];
    else if (tok.startsWith("--git-dir=")) gitDir = tok.slice("--git-dir=".length);
    else if (GIT_VALUE_FLAGS.has(tok)) i += 1;
  }
  return gitDir ? [...dirs, gitDir] : dirs;
}

/** `current` means the push targets the branch checked out in `dirs`, applied in order to the caller's directory. */
export interface ForcePushTarget { readonly dirs: readonly string[]; readonly branch: "default" | "current"; }

const PUSH_VALUE_FLAGS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const REDIRECT_RE = /^(?:\d*|&)(?:>>?|<)&?/;
const DEFAULT_REFS = ["refs/heads/main", "refs/heads/master"];

function withoutRedirects(rawArgs: readonly string[]): string[] {
  const args: string[] = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const redirect = REDIRECT_RE.exec(rawArgs[i]!);
    if (!redirect) args.push(rawArgs[i]!.replace(/[<>].*$/, ""));
    else if (redirect[0] === rawArgs[i]) i += 1;
  }
  return args;
}

function readPushArgs(args: readonly string[]): { readonly force: boolean; readonly everyBranch: boolean; readonly refspecs: readonly string[] } {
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
  return { force, everyBranch, refspecs: positionals.slice(1) };
}

/** `current` when only the shell knows the branch. */
function refspecTarget(refspec: string): ForcePushTarget["branch"] | null {
  const [src = "", dst = src] = refspec.replace(/^\+/, "").split(":");
  if (dst === "HEAD" || dst === "@" || dst.includes("$")) return "current";
  const ref = dst.startsWith("refs/") ? dst : `refs/heads/${dst.replace(/^heads\//, "")}`, star = ref.indexOf("*");
  return (src === "" && dst === "") || DEFAULT_REFS.some((r) => (star < 0 ? r === ref : r.startsWith(ref.slice(0, star)))) ? "default" : null;
}

function forcePushBranch(rawArgs: readonly string[]): ForcePushTarget["branch"] | null {
  const { force, everyBranch, refspecs } = readPushArgs(withoutRedirects(rawArgs));
  if (force && everyBranch) return "default";
  if (refspecs.length === 0) return force ? "current" : null;
  const targets = refspecs.filter((r) => force || r.startsWith("+")).map(refspecTarget);
  return targets.includes("default") ? "default" : targets.includes("current") ? "current" : null;
}

/** Finds the pushes in a shell line that would force-update main/master or the branch that is checked out. */
export function findForcePushTargets(command: string): ForcePushTarget[] {
  const out: ForcePushTarget[] = [];
  for (const { tokens, dirs: cwd } of simpleCommands(command)) {
    if (matchTokens(tokens)?.event !== "push") continue;
    const branch = forcePushBranch(tokens.slice(skipCommandFlags(tokens, 1, GIT_VALUE_FLAGS, true) + 1));
    if (branch) out.push({ dirs: commandDirs(tokens, cwd), branch });
  }
  return out;
}
