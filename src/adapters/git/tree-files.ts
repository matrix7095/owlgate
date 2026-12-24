import { parseTreeZ, type TreeRow } from "../../kernel/git-output.js";
import { runGitRaw } from "./run.js";

/** Reads files of one commit and follows symbolic links inside it. `broken` means that the commit names a file that cannot be read, which is never the same as no file. */
export type TreeBlob = { readonly status: "found"; readonly blobSha: string } | { readonly status: "absent" } | { readonly status: "broken"; readonly reason: string };
export type TreeFile = { readonly status: "found"; readonly raw: string; readonly blobSha: string } | Exclude<TreeBlob, { readonly status: "found" }>;

const LINK = "120000", MAX_LINKS = 8;
const ABSENT = { status: "absent" } as const;
const broken = (reason: string) => ({ status: "broken", reason }) as const;
const segmentsOf = (path: string): string[] => path.split("/").filter(Boolean);

/** Null when Git does not know the path. BUG(port): a Git call that fails also gives null, so a policy that cannot be read counts as none. */
function readRow(repoRoot: string, ref: string, path: string): TreeRow | "unreadable" | null {
  let raw: string;
  try { raw = runGitRaw(repoRoot, ["ls-tree", "-z", ref, "--", path]); } catch { return null; }
  return raw ? parseTreeZ(raw)[0] ?? "unreadable" : null;
}

function findBlob(repoRoot: string, ref: string, relPath: string): TreeBlob {
  const parts = segmentsOf(relPath).map((name) => ({ name, linked: false })), folder: string[] = [];
  let links = 0;
  for (let part = parts.shift(); part; part = parts.shift()) {
    const { name, linked } = part, path = [...folder, name].join("/");
    // A path that only a link leads to was promised by the commit, so its absence is an error.
    const missing = (reason: string): TreeBlob => (linked ? broken(reason) : ABSENT);
    if (name === ".") continue;
    if (name === "..") {
      if (folder.pop() === undefined) return broken(`Symlink escapes repository at ${relPath}`);
      continue;
    }
    const row = readRow(repoRoot, ref, path);
    if (!row) return missing(`Broken symlink target ${path}`);
    if (row === "unreadable") return broken(`Unreadable tree entry at ${path}`);
    if (row.mode === LINK) {
      links += 1;
      if (links > MAX_LINKS) return broken(`Symlink loop at ${relPath}`);
      const target = readLink(repoRoot, row.sha);
      if (target === null) return broken(`Unreadable symlink at ${path}`);
      if (!target || target.startsWith("/")) return broken(`Absolute or empty symlink at ${path}`);
      parts.unshift(...segmentsOf(target).map((segment) => ({ name: segment, linked: true })));
    } else if (parts.length > 0) {
      if (row.kind !== "tree") return missing(`Expected directory at ${path}`);
      folder.push(name);
    } else return row.kind === "blob" ? { status: "found", blobSha: row.sha } : missing(`Expected blob at ${path}`);
  }
  return broken(`Empty path at ${relPath}`);
}

function readLink(repoRoot: string, sha: string): string | null {
  try { return runGitRaw(repoRoot, ["cat-file", "blob", sha]).trim(); } catch { return null; }
}

function readBlob(repoRoot: string, blob: TreeBlob): TreeFile {
  if (blob.status !== "found") return blob;
  try { return { ...blob, raw: runGitRaw(repoRoot, ["cat-file", "blob", blob.blobSha]) }; }
  catch { return broken(`Unable to read blob ${blob.blobSha}`); }
}

export const readGitFileAtRef = (repoRoot: string, ref: string, path: string): TreeFile => readBlob(repoRoot, findBlob(repoRoot, ref, path));

export interface TreeFiles {
  /** False when Git could not list the commit. */
  readonly isListed: boolean;
  readonly find: (path: string) => TreeBlob;
  readonly read: (path: string) => TreeFile;
}

/** Asks Git once for all `paths`. Name the top folder of each path too: when it is a link, the path is followed step by step. */
export function openTree(repoRoot: string, ref: string, paths: readonly string[]): TreeFiles {
  let rows: ReadonlyMap<string, TreeRow> | null = null;
  try { rows = new Map(parseTreeZ(runGitRaw(repoRoot, ["ls-tree", "-z", ref, "--", ...paths])).map((row) => [row.path, row])); } catch {}
  const find = (path: string): TreeBlob => {
    const row = rows?.get(path);
    if (!rows || rows.get(segmentsOf(path)[0]!)?.mode === LINK || row?.mode === LINK) return findBlob(repoRoot, ref, path);
    return row?.kind === "blob" ? { status: "found", blobSha: row.sha } : ABSENT;
  };
  return { isListed: rows !== null, find, read: (path) => readBlob(repoRoot, find(path)) };
}
