import { isPlainObject, normalizeVersion } from "../../kernel/utils.js";

const RELEASES = "matrix7095/owlgate/releases", TIMEOUT_MS = 10_000;
export const releaseUrl = (version: string): string => `https://github.com/${RELEASES}/tag/v${version}`;

export interface ReleaseAsset { readonly size: number; readonly digest: string }

function publishedBundle(body: Record<string, unknown>, version: string): ReleaseAsset | undefined {
  if (body["draft"] !== false || body["prerelease"] !== false || body["tag_name"] !== `v${version}` || !/^\d+\.\d+\.\d+$/.test(version)) return undefined;
  const assets: unknown = body["assets"];
  if (!Array.isArray(assets)) return undefined;
  const asset: unknown = assets.find((item: unknown) => isPlainObject(item) && item["name"] === `owlgate-${version}.mjs`);
  if (!isPlainObject(asset) || asset["state"] !== "uploaded") return undefined;
  const size = asset["size"], digest = asset["digest"];
  return typeof size === "number" && size > 0 && typeof digest === "string" && /^sha256:[a-f0-9]{64}$/.test(digest) ? { size, digest } : undefined;
}

/** The latest published version of OwlGate. */
export async function readLatestRelease(fetcher: typeof fetch): Promise<{ readonly ok: true; readonly version: string; readonly asset?: ReleaseAsset } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await fetcher(`https://api.github.com/repos/${RELEASES}/latest`, { redirect: "error", headers: { Accept: "application/vnd.github+json", "User-Agent": "owlgate" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return { ok: false, error: `GitHub Releases API HTTP ${res.status}` };
    const body: unknown = await res.json(), version = isPlainObject(body) && typeof body["tag_name"] === "string" ? normalizeVersion(body["tag_name"]) : null;
    if (!version || !isPlainObject(body)) return { ok: false, error: "GitHub Releases did not return a valid version" };
    const asset = publishedBundle(body, version);
    return { ok: true, version, ...(asset ? { asset } : {}) };
  } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
}
