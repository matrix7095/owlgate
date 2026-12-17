import { execFileSync } from "node:child_process";

export const DEFAULT_FORGE_TIMEOUT_MS = 10_000, DEFAULT_FORGE_PROBE_TIMEOUT_MS = 3_000;
export interface HttpResponseLike {
  readonly ok: boolean; readonly status: number; readonly bodyUsed?: boolean;
  readonly headers?: { get(name: string): string | null } | null;
  readonly body?: { cancel(reason?: unknown): Promise<void> } | null;
  json(): Promise<unknown>; text(): Promise<string>;
}
export interface FetchInitLike {
  readonly method?: string; readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string; readonly timeoutMs?: number; readonly redirect?: "error" | "manual"; readonly signal?: AbortSignal | null;
}
export type FetchLike = (url: string, init?: FetchInitLike) => Promise<HttpResponseLike>;

export async function cancelUnreadBody(res: HttpResponseLike): Promise<void> {
  if (!res.bodyUsed && res.body) { try { await res.body.cancel(); } catch {} }
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const MAX_SAME_ORIGIN_REDIRECTS = 5;

/**
 * Sends a request with credentials and follows a redirect only to the same origin. A forge API that
 * redirects elsewhere would otherwise receive the token in a header fetch does not strip on its own
 * (GitLab's `PRIVATE-TOKEN`). A non-GET request follows only 307 and 308, which keep the method and body.
 * Answers the last response, or null when the redirect leaves the origin or there are too many.
 */
export async function fetchSameOrigin(fetchFn: FetchLike, url: string, init: FetchInitLike): Promise<HttpResponseLike | null> {
  const method = (init.method ?? "GET").toUpperCase();
  let current = url;
  for (let hop = 0; ; hop++) {
    const res = await fetchFn(current, { ...init, redirect: "manual" });
    if (!REDIRECT_STATUSES.has(res.status)) return res;
    await cancelUnreadBody(res);
    const location = res.headers?.get("location");
    if (!location || hop >= MAX_SAME_ORIGIN_REDIRECTS || (method !== "GET" && res.status !== 307 && res.status !== 308)) return null;
    let next: URL;
    try { next = new URL(location, current); } catch { return null; }
    if (next.origin !== new URL(current).origin) return null;
    current = next.href;
  }
}

export function defaultFetch(defaultTimeoutMs = DEFAULT_FORGE_TIMEOUT_MS): FetchLike {
  return async (url, init) => {
    const timeoutMs = init?.timeoutMs ?? defaultTimeoutMs;
    const timeoutSig = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
    const signal = init?.signal && timeoutSig ? AbortSignal.any([init.signal, timeoutSig]) : (init?.signal ?? timeoutSig);
    const res = await fetch(url, {
      ...(init?.redirect ? { redirect: init.redirect } : {}),
      ...(init?.method ? { method: init.method } : {}), ...(init?.headers ? { headers: { ...init.headers } } : {}),
      ...(init?.body !== undefined ? { body: init.body } : {}), ...(signal ? { signal } : {}),
    });
    return { ok: res.ok, status: res.status, get bodyUsed() { return res.bodyUsed; }, headers: res.headers, body: res.body, json: () => res.json(), text: () => res.text() };
  };
}

export function resolveForgeToken(remoteUrl: string | null): string | null {
  const envToken = process.env["OWLGATE_FORGE_TOKEN"]?.trim();
  if (envToken) return envToken;
  const originBase = extractOriginBase(remoteUrl);
  let host: string | null = null, protocol = "https";
  if (originBase) try { const p = new URL(originBase); host = p.host.toLowerCase(); protocol = p.protocol.replace(":", ""); } catch {}
  if (host === "github.com") {
    const ghEnv = process.env["GH_TOKEN"]?.trim() || process.env["GITHUB_TOKEN"]?.trim();
    if (ghEnv) return ghEnv;
  }
  if (host) {
    try {
      // Only read stored credentials: never let git (or a credential manager) prompt the user
      // in the terminal or a GUI while owlgate looks for a token in the background.
      const out = execFileSync("git", ["credential", "fill"], {
        input: `protocol=${protocol}\nhost=${host}\n\n`, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], timeout: 3000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GCM_INTERACTIVE: "never" },
      });
      const pw = out.split("\n").find((l) => l.startsWith("password="))?.slice(9).trim();
      if (pw) return pw;
    } catch {}
  }
  if (host === "github.com") {
    try {
      const tok = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).trim();
      if (tok) return tok;
    } catch {}
  }
  return null;
}

export const trimTrailingSlash = (url: string): string => url.replace(/\/+$/, "");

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
