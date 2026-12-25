import { compareSemver, isPlainObject } from "../../kernel/utils.js";

/** The latest version tag of OwlGate. Orca installs a plugin from a tag, which exists before the release is published. */
const API = "https://api.github.com/", REPO = `${API}repos/matrix7095/owlgate`, MAX_PAGES = 10, TOTAL_MS = 8_000, PAGE_MS = 5_000;
const RELEASE_TAG = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?$/;

const nextPage = (link: string | null): string | null =>
  (link ?? "").split(",").map((part) => /<([^>]+)>\s*;\s*rel=["']?next["']?/i.exec(part)?.[1]).find((url) => url?.startsWith(API)) ?? null;
const tagOf = (row: unknown): string => {
  const { name, ref } = isPlainObject(row) ? row : {};
  return typeof name === "string" ? name.trim() : typeof ref === "string" ? ref.replace(/^refs\/tags\//, "").trim() : "";
};

export async function fetchLatestReleaseTag(fetcher: typeof fetch = fetch): Promise<{ readonly ok: boolean; readonly tag?: string; readonly error?: string }> {
  const deadline = Date.now() + TOTAL_MS, tags: string[] = [];
  let url: string | null = `${REPO}/git/matching-refs/tags/v`, hasFallenBack = false;
  try {
    for (let page = 0; page < MAX_PAGES && url; page += 1) {
      const res = await fetcher(url, { headers: { Accept: "application/vnd.github+json", "User-Agent": "owlgate" }, signal: AbortSignal.timeout(Math.min(PAGE_MS, Math.max(1_000, deadline - Date.now()))) });
      if (res.status === 404 && !hasFallenBack) {
        [hasFallenBack, url] = [true, `${REPO}/tags?per_page=100`];
        continue;
      }
      if (!res.ok) return { ok: false, error: `GitHub HTTP ${res.status}` };
      const rows: unknown = await res.json();
      if (!Array.isArray(rows)) return { ok: false, error: "Invalid GitHub response format." };
      tags.push(...rows.map(tagOf).filter((tag) => RELEASE_TAG.test(tag)));
      url = nextPage(res.headers?.get?.("link") ?? null);
      if (Date.now() >= deadline) break;
    }
  } catch (err) { return { ok: false, error: err instanceof Error ? err.message : String(err) }; }
  // The pages are not in the order of the versions, so a part of them does not show the latest one.
  if (url) return { ok: false, error: "Version tag pagination did not complete; retry later." };
  const latest = tags.sort((a, b) => compareSemver(b, a))[0];
  return latest ? { ok: true, tag: latest } : { ok: false, error: "No usable version tags found." };
}
