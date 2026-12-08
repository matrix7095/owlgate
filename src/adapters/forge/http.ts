import { execFileSync } from "node:child_process";

export interface HttpResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  },
) => Promise<HttpResponseLike>;

export function defaultFetch(): FetchLike {
  return async (url, init) => {
    const res = await fetch(url, {
      ...(init?.method ? { method: init.method } : {}),
      ...(init?.headers ? { headers: { ...init.headers } } : {}),
      ...(init?.body !== undefined ? { body: init.body } : {}),
    });
    return {
      ok: res.ok,
      status: res.status,
      json: () => res.json(),
      text: () => res.text(),
    };
  };
}

export function resolveForgeToken(remoteUrl: string | null): string | null {
  const envToken = process.env["OWLGATE_FORGE_TOKEN"]?.trim();
  if (envToken) return envToken;
  const originBase = extractOriginBase(remoteUrl);
  let host: string | null = null;
  let protocol = "https";
  if (originBase) {
    try {
      const parsed = new URL(originBase);
      host = parsed.host.toLowerCase();
      protocol = parsed.protocol.replace(":", "");
    } catch {
    }
  }
  if (host === "github.com") {
    const ghEnv = process.env["GH_TOKEN"]?.trim() || process.env["GITHUB_TOKEN"]?.trim();
    if (ghEnv) return ghEnv;
  }
  if (host) {
    try {
      const input = `protocol=${protocol}\nhost=${host}\n\n`;
      const out = execFileSync("git", ["credential", "fill"], {
        input,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "ignore"],
        timeout: 3000,
      });
      for (const line of out.split("\n")) {
        if (line.startsWith("password=")) {
          const val = line.slice("password=".length).trim();
          if (val) return val;
        }
      }
    } catch {
    }
  }
  if (host === "github.com") {
    try {
      const ghToken = execFileSync("gh", ["auth", "token"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 3000,
      }).trim();
      if (ghToken) return ghToken;
    } catch {
    }
  }
  return null;
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function extractOriginBase(remoteUrl: string | null): string | null {
  if (!remoteUrl) return null;
  const ssh = /^[^@]+@([^:]+):(.+)$/.exec(remoteUrl);
  if (ssh?.[1]) {
    return `https://${ssh[1]}`;
  }
  try {
    const u = new URL(remoteUrl);
    const parts = u.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
    const prefix = parts.length > 2 ? `/${parts.slice(0, -2).join("/")}` : "";
    return `${u.protocol}//${u.host}${prefix}`;
  } catch {
    return null;
  }
}
