import { isObjectId, parseNamesZ, parseTreeZ } from "../../kernel/git-output.js";
import { runGitBytes, runGitRaw, runGitWithStatus } from "./run.js";

const MERGE_TREE_TIMEOUT_MS = 60_000;
export type MergeTreeWriteResult = { readonly ok: true; readonly treeOid: string; readonly conflictedPaths: readonly string[] } | { readonly ok: false };

/** Merges two commits without a checkout. Exit code 1 means that the merge has conflicts. */
export function runMergeTreeWriteTree(repoRoot: string, branch1: string, branch2: string, options?: { readonly conflictStyle?: "diff3" }): MergeTreeWriteResult {
  const style = options?.conflictStyle ? ["-c", `merge.conflictStyle=${options.conflictStyle}`] : [];
  const res = runGitWithStatus(repoRoot, [...style, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", branch1, branch2], MERGE_TREE_TIMEOUT_MS);
  const [treeOid = "", ...conflictedPaths] = parseNamesZ(res?.stdout ?? "");
  if (!res || res.status > 1 || !isObjectId(treeOid.trim())) return { ok: false };
  return { ok: true, treeOid: treeOid.trim(), conflictedPaths: res.status === 1 ? conflictedPaths : [] };
}

export function readGitBlobTextAtRef(repoRoot: string, ref: string, repoRelPath: string): string | null {
  try {
    const text = runGitRaw(repoRoot, ["--no-optional-locks", "show", `${ref}:${repoRelPath}`]);
    return text.includes("\0") ? null : text;
  } catch { return null; }
}

/** Reads one regular text file at a commit without fetching anything, and says why when it cannot. */
export function readLocalTextFileAtRef(repoRoot: string, ref: string, path: string, byteLimit: number):
  { readonly text: string } | { readonly problem: "absent" | "too_large" | "not_a_file" | "unreadable" } {
  const read = (...args: string[]) => runGitRaw(repoRoot, ["--no-optional-locks", ...args], undefined, undefined, true);
  try {
    const raw = read("ls-tree", "-l", "-z", ref, "--", path), row = parseTreeZ(raw)[0];
    if (!raw) return { problem: "absent" };
    if (row?.kind !== "blob" || !/^100(?:644|755)$/.test(row.mode)) return { problem: "not_a_file" };
    if ((row.size ?? 0) > byteLimit) return { problem: "too_large" };
    const text = read("cat-file", "blob", row.sha);
    return text.includes("\0") ? { problem: "not_a_file" } : { text };
  } catch { return { problem: "unreadable" }; }
}

export type BlobRead = { readonly ok: true; readonly raw: string } | { readonly ok: false; readonly err: string };

/** Reads many blobs with one start of Git, by object id. */
export function readBlobs(repoRoot: string, shas: readonly string[]): ReadonlyMap<string, BlobRead> {
  const failAll = (err: string) => new Map(shas.map((sha): [string, BlobRead] => [sha, { ok: false, err }]));
  if (shas.length === 0) return new Map();
  let output: Buffer;
  try { output = runGitBytes(repoRoot, ["cat-file", "--batch"], `${shas.join("\n")}\n`); } catch (err) { return failAll(err instanceof Error ? err.message : String(err)); }
  const blobs = failAll("missing from cat-file --batch response");
  let at = 0;
  for (const sha of shas) {
    const end = output.indexOf("\n", at), header = output.toString("utf8", at, Math.max(end, at)).trim(), size = Number.parseInt(header.split(/\s+/)[2] ?? "", 10), start = end + 1;
    if (end >= 0 && header.endsWith(" missing")) {
      blobs.set(sha, { ok: false, err: `missing object ${sha}` });
      at = start;
      continue;
    }
    if (end < 0 || !(size >= 0) || start + size > output.length) {
      blobs.set(sha, { ok: false, err: end < 0 ? "truncated cat-file --batch stream" : `malformed cat-file header "${header}"` });
      break;
    }
    blobs.set(sha, { ok: true, raw: output.toString("utf8", start, start + size) });
    at = start + size + (output.toString("latin1", start + size, start + size + 2) === "\r\n" ? 2 : 1);
  }
  return blobs;
}
