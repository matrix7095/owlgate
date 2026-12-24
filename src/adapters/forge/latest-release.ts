import { isPlainObject, normalizeVersion } from "../../kernel/utils.js";

const RELEASES = "matrix7095/owlgate/releases", TIMEOUT_MS = 10_000;
export const releaseUrl = (version: string): string => `https://github.com/${RELEASES}/tag/v${version}`;

/** The latest published version of OwlGate. */
export async function readLatestRelease(fetcher: typeof fetch): Promise<{ readonly ok: true; readonly version: string } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await fetcher(`https://api.github.com/repos/${RELEASES}/latest`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "owlgate" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, error: `GitHub Releases API HTTP ${res.status}` };
    const body: unknown = await res.json(), version = isPlainObject(body) && typeof body["tag_name"] === "string" ? normalizeVersion(body["tag_name"]) : null;
    return version ? { ok: true, version } : { ok: false, error: "GitHub Releases did not return a valid version" };
  } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
}
