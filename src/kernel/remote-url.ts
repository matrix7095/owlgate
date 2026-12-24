/** What the URL of a remote says about its host and repository. */

export function parseRepoSlugFromUrl(remoteUrl: string | null, fallbackName: string): string {
  if (!remoteUrl) return `local/${fallbackName}`;
  const cleaned = remoteUrl.trim().replace(/\/+$/, "").replace(/\.git$/, ""), ssh = cleaned.includes("://") ? null : /^[^@]+@[^:]+:(.+)$/.exec(cleaned);
  if (ssh?.[1]) return ssh[1];
  try {
    const parts = new URL(cleaned).pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts.length >= 2) return parts.slice(-2).join("/");
  } catch {}
  return `local/${fallbackName}`;
}

const DEFAULT_PORTS: Readonly<Record<string, string>> = { "https:": "443", "http:": "80", "ssh:": "22", "git:": "9418" };

/** `host[:port]/full/path` of a remote, without user, password and query. Null for a local path or anything else that names no host. */
export function remoteIdentity(remoteUrl: string | null): string | null {
  const raw = remoteUrl?.trim() ?? "", scp = raw.includes("://") ? null : /^(?:[^@/\\]+@)?([^:/\\@]{2,}):(?!\\)(.+)$/.exec(raw);
  try {
    const url = new URL(scp ? `ssh://${scp[1]}/${scp[2]!.replace(/^\/+/, "")}` : raw);
    const path = url.pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "").replace(/\.git$/, "");
    if (!Object.hasOwn(DEFAULT_PORTS, url.protocol) || !url.hostname || path.length < 2) return null;
    return `${url.hostname.toLowerCase()}${url.port && url.port !== DEFAULT_PORTS[url.protocol] ? `:${url.port}` : ""}${path}`;
  } catch { return null; }
}

const SSH_SCHEMES: ReadonlySet<string> = new Set(["ssh:", "git+ssh:", "ssh+git:"]);

/**
 * Returns the web origin of a remote (plus any path prefix in front of `owner/repo`).
 * SSH remotes map to `https://<host>`: the SSH port says nothing about the web port.
 * Only URLs without a scheme can use the scp-like `user@host:path` form, so a URL such as
 * `https://user@host:8443/o/r.git` keeps its port.
 */
export function extractOriginBase(remoteUrl: string | null): string | null {
  if (!remoteUrl) return null;
  const scp = remoteUrl.includes("://") ? null : /^[^@]+@([^:]+):(.+)$/.exec(remoteUrl);
  if (scp?.[1]) return `https://${scp[1]}`;
  try {
    const u = new URL(remoteUrl);
    const parts = u.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
    const origin = SSH_SCHEMES.has(u.protocol) ? `https://${u.hostname}` : `${u.protocol}//${u.host}`;
    return `${origin}${parts.length > 2 ? `/${parts.slice(0, -2).join("/")}` : ""}`;
  } catch { return null; }
}
