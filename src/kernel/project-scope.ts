import { parsePlanMarkdownSections } from "./plan-sections.js";

export const MAX_SCOPE_FILE_BYTES = 128 * 1024;
const MAX_SCOPE_CHARS = 2048;

export type ScopeFile = { readonly text: string } | { readonly problem: "absent" | "too_large" | "not_a_file" | "unreadable" };
/** `basis` holds the status and the text that decided it, so two readings can be compared without their commit. `path` is the last file read. */
export type ParsedScope = { readonly basis: string; readonly path: string } & (
  | { readonly status: "present"; readonly body: string }
  | { readonly status: "missing" }
  | { readonly status: "invalid" | "unavailable"; readonly reason: string }
);

const linkIn = (body: string): string | undefined => /^\[[^\]\n]+\]\(([^\n]*)\)$/.exec(body)?.[1]?.replace(/^\.\//, "");
const isPlainMarkdownPath = (path: string): boolean =>
  /^[\p{L}\p{N}._/-]+\.md$/iu.test(path) && !path.split("/").some((part) => !part || part === "." || part === "..");

/** Reads the one `## Project Scope` section of the root AGENTS.md, or the one Markdown file it links to. */
export function parseProjectScope(read: (path: string) => ScopeFile): ParsedScope & { readonly linked?: string } {
  let path = "AGENTS.md", linked: string | undefined;
  const seen: string[] = [];
  const done = <T extends { readonly status: string }>(outcome: T) => ({ ...outcome, path, basis: JSON.stringify([outcome.status, path, ...seen]), ...(linked ? { linked } : {}) });
  const invalid = (reason: string) => done({ status: "invalid" as const, reason });
  const broken = (problem: "absent" | "too_large" | "not_a_file" | "unreadable") => problem === "unreadable"
    ? done({ status: "unavailable" as const, reason: `${path} cannot be read from the local Git objects` })
    : invalid(problem === "absent" ? `the linked file ${path} does not exist` : problem === "too_large" ? `${path} is over 128 KiB` : `${path} is not a regular text file`);
  const isTooLarge = (text: string) => new TextEncoder().encode(text).length > MAX_SCOPE_FILE_BYTES;

  const agents = read(path);
  if (!("text" in agents)) return agents.problem === "absent" ? done({ status: "missing" as const }) : broken(agents.problem);
  const sections = parsePlanMarkdownSections(agents.text, 2).filter((s) => s.level === 2 && s.normalizedHeading === "project scope");
  seen.push(...sections.map((s) => s.body));
  if (isTooLarge(agents.text)) return broken("too_large");
  if (sections.length === 0) return done({ status: "missing" as const });
  if (sections.length > 1) return invalid(`AGENTS.md has ${sections.length} "## Project Scope" sections; keep one`);
  let body = sections[0]!.body;
  const target = linkIn(body);
  if (target !== undefined) {
    if (!isPlainMarkdownPath(target)) return invalid(`the scope link "${target}" is not a plain relative .md path`);
    path = linked = target;
    const file = read(path);
    if (!("text" in file)) return broken(file.problem);
    seen.push(file.text);
    if (isTooLarge(file.text)) return broken("too_large");
    body = file.text.trim();
    if (linkIn(body) !== undefined) return invalid(`${path} only links to another file; it must hold the scope itself`);
  }
  if (!body) return invalid(`the scope in ${path} is empty`);
  if (body.length > MAX_SCOPE_CHARS) return invalid(`the scope in ${path} has ${body.length} characters; the limit is ${MAX_SCOPE_CHARS}`);
  return done({ status: "present" as const, body });
}
