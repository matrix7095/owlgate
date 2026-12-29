/** Readers for the text that Git prints or stores. Ask Git for `-z` output wherever a path can appear: without it Git quotes unusual names. */

const OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i, SHORT_OBJECT_ID = /^[0-9a-f]{7,64}$/i;
/** True for a full object ID, SHA-1 or SHA-256. */
export const isObjectId = (v: string | null | undefined): v is string => Boolean(v && OBJECT_ID.test(v));
/** True for a full object ID or an abbreviation of at least 7 digits. */
export const isObjectIdPrefix = (v: string | null | undefined): v is string => Boolean(v && SHORT_OBJECT_ID.test(v));

/** The names in `-z` output that holds nothing else. */
export const parseNamesZ = (raw: string): string[] => raw.split("\0").filter(Boolean);

interface ChangedPath { readonly path: string; readonly sourcePath?: string }
export interface LineStat extends ChangedPath { readonly added: number; readonly deleted: number }

const lineCount = (field: string): number => (field === "-" ? 0 : Number.parseInt(field, 10) || 0);

/** `diff --numstat -z`. A renamed file has an empty path here, and its old and new path follow as separate fields. */
export function parseNumstatZ(raw: string): LineStat[] {
  const fields = raw.split("\0"), out: LineStat[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const [added, deleted, ...rest] = fields[i]!.split("\t");
    if (added === undefined || deleted === undefined || rest.length === 0) continue;
    const name = rest.join("\t"), sourcePath = name ? undefined : fields[i + 1], path = name || fields[i + 2] || sourcePath;
    if (!name) i += 2;
    if (path) out.push({ path, ...(sourcePath && sourcePath !== path ? { sourcePath } : {}), added: lineCount(added), deleted: lineCount(deleted) });
  }
  return out;
}

export interface RawDiffRow { readonly path: string; readonly oldMode: string; readonly newMode: string; readonly oldBlob: string; readonly newBlob: string; readonly status: string }

/** `diff --no-renames --raw -z`, with or without `--numstat`. Only `--numstat` can tell that a file is binary. */
export function parseRawDiffZ(raw: string): { readonly rows: readonly RawDiffRow[]; readonly binaryPaths: ReadonlySet<string> } {
  const fields = raw.split("\0"), rows: RawDiffRow[] = [], binaryPaths = new Set<string>();
  let i = 0;
  for (; fields[i]?.startsWith(":") && fields[i + 1]; i += 2) {
    const [oldMode, newMode, oldBlob, newBlob, status] = fields[i]!.slice(1).split(" ");
    if (oldMode && newMode && oldBlob && newBlob && status) rows.push({ path: fields[i + 1]!, oldMode, newMode, oldBlob, newBlob, status });
  }
  for (const field of fields.slice(i)) if (field.startsWith("-\t-\t") && field.length > 4) binaryPaths.add(field.slice(4));
  return { rows, binaryPaths };
}

export interface StatusRow extends ChangedPath { readonly code: string }

/** `status --porcelain=v1 -z`. A renamed or copied file is listed under its new path. */
export function parseStatusZ(raw: string): StatusRow[] {
  const fields = raw.split("\0"), out: StatusRow[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const row = fields[i]!;
    if (row.length < 4) continue;
    const code = row.slice(0, 2), sourcePath = code.includes("R") ? fields[i + 1] : undefined;
    out.push({ code, path: row.slice(3), ...(sourcePath ? { sourcePath } : {}) });
    if (/[RC]/.test(code)) i += 1;
  }
  return out;
}

export interface TreeRow { readonly mode: string; readonly kind: string; readonly sha: string; readonly size: number | null; readonly path: string }

const TREE_ROW = /^(\d{6}) (\S+) ([0-9a-f]{40,64})(?: +(\d+|-|BAD))?\t([^]+)$/;

/** `ls-tree -z`, with or without `-l` for the size. Git prints `-` for a folder and `BAD` for a blob that is missing. */
export const parseTreeZ = (raw: string): TreeRow[] => parseNamesZ(raw).flatMap((row) => {
  const [, mode, kind, sha, size, path] = TREE_ROW.exec(row) ?? [];
  return mode && kind && sha && path ? [{ mode, kind, sha, size: size && /^\d/.test(size) ? Number(size) : null, path }] : [];
});

export const REFS_FORMAT = "--format=%(refname)%09%(symref)%09%(objectname)";
/** `target` is the ref that a symbolic ref points at, or an empty text. */
export interface RefRow { readonly target: string; readonly sha: string }

/** `for-each-ref` with `REFS_FORMAT`, by full ref name. */
export const parseRefs = (raw: string): ReadonlyMap<string, RefRow> => new Map(raw.split(/\r?\n/).flatMap((line) => {
  const [name, target = "", sha = ""] = line.split("\t");
  return name ? [[name, { target, sha }] as const] : [];
}));

export interface PushUpdate { readonly localRef: string; readonly localSha: string; readonly remoteRef: string; readonly remoteSha: string }

/** What Git writes to the standard input of a `pre-push` hook. */
export const parsePushUpdates = (stdin: string): PushUpdate[] => stdin.split(/\r?\n/).flatMap((line) => {
  const [localRef, localSha, remoteRef, remoteSha] = line.trim().split(/\s+/);
  return localRef && localSha && remoteRef && remoteSha ? [{ localRef, localSha, remoteRef, remoteSha }] : [];
});

const INCLUDE_RE = /^\s*\[(?:include|includeIf)\b/im;
const CONFIG_HEADER_RE = /^\[\s*([A-Za-z0-9-]+)(?:\s+"([^"\\]*)")?\s*\]\s*(?:[#;].*)?$/;
const QUOTED_VALUE_RE = /^"([^"\\]*)"\s*(?:[#;].*)?$/;

/** Reads one section of a Git config file. Null means that only Git itself can answer: an include, an escape, or a line that `abortRe` matches. */
export function parseGitConfigSection(
  text: string, section: string, subsection: string | null, abortRe?: RegExp, firstWins = false,
): ReadonlyMap<string, string> | null {
  if (INCLUDE_RE.test(text) || abortRe?.test(text)) return null;
  let active = false;
  const entries = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";")) continue;
    if (t.startsWith("[")) {
      const header = CONFIG_HEADER_RE.exec(t);
      if (!header) return null;
      active = header[1]!.toLowerCase() === section && (header[2] ?? null) === subsection;
      continue;
    }
    if (!active) continue;
    const eq = t.indexOf("="); if (eq === -1) continue;
    const key = t.slice(0, eq).trim().toLowerCase();
    let val = t.slice(eq + 1).trim();
    if (/["\\]/.test(val)) {
      const quoted = QUOTED_VALUE_RE.exec(val);
      if (!quoted) return null;
      val = quoted[1]!;
    } else val = val.replace(/[#;].*$/, "").trim();
    if (firstWins && (!val || entries.has(key))) continue;
    entries.set(key, val);
  }
  return entries;
}
