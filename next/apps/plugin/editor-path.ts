/** Turns the file that a finding names into a path below its worktree, which is what the editor of Orca takes. Null for a file outside of it. */
interface PathParts { readonly root: string; readonly names: readonly string[] }

const hasControlCharacter = (text: string): boolean => /[\x00-\x1f\x7f]/.test(text);

/** Null for a path that leaves its own root, or that depends on the current folder of a Windows drive. */
function splitPath(raw: unknown): PathParts | null {
  if (typeof raw !== "string" || hasControlCharacter(raw) || !raw.trim()) return null;
  const path = raw.trim().replace(/\\/g, "/"), root = /^(?:[A-Za-z]:\/|\/\/?)/.exec(path)?.[0] ?? "", names: string[] = [];
  if (!root && /^[A-Za-z]:/.test(path)) return null;
  for (const name of path.slice(root.length).split("/")) {
    if (name === "..") { if (names.pop() === undefined) return null; } else if (name && name !== ".") names.push(name);
  }
  return { root: root.toLowerCase(), names };
}

export function normalizeFindingPathForEditor(worktreePath: string, rawFile: string): string | null {
  const file = splitPath(rawFile), base = file?.root ? splitPath(worktreePath) : { root: "", names: [] };
  if (!file || !base || base.root !== file.root) return null;
  const isSame = (a: string, b: string | undefined) => (file.root.includes(":") ? a.toLowerCase() === b?.toLowerCase() : a === b);
  return base.names.every((name, i) => isSame(name, file.names[i])) ? file.names.slice(base.names.length).join("/") || null : null;
}
