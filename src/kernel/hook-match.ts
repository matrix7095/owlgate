import type { PolicyEvent } from "./policy.js";

export interface HookCommandMatch {
  readonly event: PolicyEvent;
  readonly matched: "git push" | "gh pr create" | "gh pr merge";
}

function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escaped = true;
      cur += ch;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === ";" || ch === "\n" || ch === "|") {
        segments.push(cur);
        cur = "";
        if (ch === "|" && command[i + 1] === "|") i += 1;
        continue;
      }
      if (ch === "&" && command[i + 1] === "&") {
        segments.push(cur);
        cur = "";
        i += 1;
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) {
    segments.push(cur);
  }
  return segments;
}

function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && !inSingle) {
      escaped = true;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && /\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function basenameOf(token: string): string {
  const normalized = token.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return (idx === -1 ? normalized : normalized.slice(idx + 1)).toLowerCase();
}

const GIT_VALUE_FLAGS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

function matchSegment(segment: string): HookCommandMatch | null {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const tokens = tokenizeSegment(trimmed);
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (ENV_ASSIGN_RE.test(tok)) {
      i += 1;
      continue;
    }
    const base = basenameOf(tok);
    if (base === "env" || base === "command" || base === "exec") {
      i += 1;
      while (i < tokens.length && (tokens[i]!.startsWith("-") || ENV_ASSIGN_RE.test(tokens[i]!))) {
        i += 1;
      }
      continue;
    }
    break;
  }

  const cmdToken = tokens[i];
  if (!cmdToken) return null;
  const cmd = basenameOf(cmdToken);
  i += 1;

  if (cmd === "git" || cmd === "git.exe") {
    while (i < tokens.length) {
      const tok = tokens[i]!;
      if (tok === "--") {
        i += 1;
        break;
      }
      if (GIT_VALUE_FLAGS.has(tok)) {
        i += 2;
        continue;
      }
      if (tok.startsWith("-")) {
        i += 1;
        continue;
      }
      break;
    }
    const sub = tokens[i]?.toLowerCase();
    if (sub === "push") {
      return { event: "push", matched: "git push" };
    }
    return null;
  }

  if (cmd === "gh" || cmd === "gh.exe") {
    while (i < tokens.length && tokens[i]!.startsWith("-")) {
      i += 1;
    }
    const sub1 = tokens[i]?.toLowerCase();
    if (sub1 !== "pr") return null;
    i += 1;
    while (i < tokens.length && tokens[i]!.startsWith("-")) {
      i += 1;
    }
    const sub2 = tokens[i]?.toLowerCase();
    if (sub2 === "create") return { event: "pr_create", matched: "gh pr create" };
    if (sub2 === "merge") return { event: "pr_merge", matched: "gh pr merge" };
    return null;
  }

  return null;
}

export function matchGatedShellCommand(command: string): HookCommandMatch | null {
  if (!command.trim()) return null;
  for (const segment of splitShellSegments(command)) {
    const hit = matchSegment(segment);
    if (hit) return hit;
  }
  return null;
}
