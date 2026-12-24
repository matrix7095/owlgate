/** One spelling for a path, so that two spellings of the same folder compare equal. It looks at the text only, and runs in the panel too. */
export function normalizeWorktreePathKey(raw: string | null | undefined): string {
  let path = typeof raw === "string" ? raw.trim().replace(/\\/g, "/") : "";
  if (/^\/\/\?\/UNC\//i.test(path)) path = `//${path.slice(8)}`;
  else if (/^\/\/\?\/[A-Za-z]:/.test(path)) path = path.slice(4);
  if (/^\/+$/.test(path)) return "/";
  const isShare = path.startsWith("//");
  path = isShare ? `//${path.slice(2).replace(/\/+/g, "/")}` : path.replace(/\/+/g, "/");
  if (/^[A-Za-z]:\/$/.test(path)) return path.toLowerCase();
  if (path !== "//") path = path.replace(/\/$/, "");
  // Windows does not tell upper case from lower case.
  return isShare || /^[A-Za-z]:(\/|$)/.test(path) ? path.toLowerCase() : path;
}

/** One spelling for the root of a project. Unlike a worktree key it keeps the separators of the host, because it is also shown and stored. */
export function normRepoPathKey(raw: string): string {
  const path = raw.replace(/[\\/]+$/, "");
  return /^[A-Za-z]:[\\/]/.test(path) || /^(?:\\\\|\/\/)/.test(path) ? path.replace(/\//g, "\\").toLowerCase() : path;
}
