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
