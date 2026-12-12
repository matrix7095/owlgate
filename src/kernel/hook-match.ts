import type { PolicyEvent } from "./policy.js";

export interface HookCommandMatch { readonly event: PolicyEvent; readonly matched: "git push" | "gh pr create" | "gh pr merge"; }

function scanShell(input: string, mode: "segments" | "tokens"): string[] {
  const out: string[] = [], keepQuote = mode === "segments";
  let cur = "", inSingle = false, inDouble = false, escaped = false;
  const flush = () => { if (keepQuote || cur.length > 0) { out.push(cur); cur = ""; } };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (escaped) { cur += ch; escaped = false; }
    else if (ch === "\\" && !inSingle) { escaped = true; if (keepQuote) cur += ch; }
    else if (ch === "'" && !inDouble) { inSingle = !inSingle; if (keepQuote) cur += ch; }
    else if (ch === '"' && !inSingle) { inDouble = !inDouble; if (keepQuote) cur += ch; }
    else if (!inSingle && !inDouble) {
      if (keepQuote && (ch === ";" || ch === "\n" || ch === "|" || (ch === "&" && input[i + 1] === "&"))) {
        flush();
        if ((ch === "|" && input[i + 1] === "|") || ch === "&") i += 1;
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

function matchSegment(segment: string): HookCommandMatch | null {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const tokens = scanShell(trimmed, "tokens");
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (ENV_ASSIGN_RE.test(tok)) i += 1;
    else if (/^(?:env|command|exec)$/.test(basenameOf(tok))) {
      i += 1;
      while (i < tokens.length && (tokens[i]!.startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]!))) i += 1;
    } else break;
  }
  const cmdToken = tokens[i++];
  if (!cmdToken) return null;
  const cmd = basenameOf(cmdToken);
  if (cmd === "git" || cmd === "git.exe") {
    i = skipCommandFlags(tokens, i, GIT_VALUE_FLAGS, true);
    return tokens[i]?.toLowerCase() === "push" ? { event: "push", matched: "git push" } : null;
  }
  if (cmd === "gh" || cmd === "gh.exe") {
    i = skipCommandFlags(tokens, i, GH_VALUE_FLAGS, false);
    if (tokens[i++]?.toLowerCase() !== "pr") return null;
    i = skipCommandFlags(tokens, i, GH_VALUE_FLAGS, false);
    const sub = tokens[i]?.toLowerCase();
    return sub === "create" ? { event: "pr_create", matched: "gh pr create" } : sub === "merge" ? { event: "pr_merge", matched: "gh pr merge" } : null;
  }
  return null;
}

export function matchGatedShellCommand(command: string): HookCommandMatch | null {
  if (!command.trim()) return null;
  for (const seg of scanShell(command, "segments")) { const hit = matchSegment(seg); if (hit) return hit; }
  return null;
}
