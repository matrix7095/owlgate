import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectForge, FORGE_FALLBACK_CACHE_TTL_MS, FORGE_PROBE_CACHE_TTL_MS, fileForgeDetectionCache,
} from "../../src/adapters/forge/detect.js";
import { resolveForgeToken, type FetchLike } from "../../src/adapters/forge/http.js";

const REMOTE = "https://code.internal.example/org/app.git";
const probeFetch = (okSuffix: string | null) => {
  const urls: string[] = [];
  const fn: FetchLike = async (url) => {
    urls.push(url);
    const ok = okSuffix !== null && url.endsWith(okSuffix);
    return { ok, status: ok ? 200 : 404, json: async () => ({}), text: async () => "" };
  };
  return { fn, urls };
};

describe("forge detection cache", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "owlgate-forge-cache-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("probes a self-hosted forge once and reuses the answer until it expires", async () => {
    const cache = fileForgeDetectionCache(dir), t0 = 1_700_000_000_000;
    const first = probeFetch("/api/v1/version");
    const res = await detectForge({ remoteUrl: REMOTE, fetchFn: first.fn, cache, nowMs: t0 });
    expect(res).toMatchObject({ type: "gitea", source: "http_probe" });
    expect(first.urls).toHaveLength(2);

    const second = probeFetch(null);
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: second.fn, cache, nowMs: t0 + FORGE_PROBE_CACHE_TTL_MS - 1 })).toEqual(res);
    expect(second.urls).toEqual([]);

    const expired = probeFetch("/api/v4/version");
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: expired.fn, cache, nowMs: t0 + FORGE_PROBE_CACHE_TTL_MS })).toMatchObject({ type: "gitlab" });
    expect(expired.urls).toHaveLength(1);
  });

  it("keeps a fallback answer for a shorter time and survives a new process via the file", async () => {
    const t0 = 1_700_000_000_000;
    const down = probeFetch(null);
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: down.fn, cache: fileForgeDetectionCache(dir), nowMs: t0 })).toMatchObject({ type: "generic-git", source: "fallback" });
    expect(down.urls).toHaveLength(3);
    const again = probeFetch(null);
    await detectForge({ remoteUrl: REMOTE, fetchFn: again.fn, cache: fileForgeDetectionCache(dir), nowMs: t0 + 1_000 });
    expect(again.urls).toEqual([]);
    const later = probeFetch("/api/v3/meta");
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: later.fn, cache: fileForgeDetectionCache(dir), nowMs: t0 + FORGE_FALLBACK_CACHE_TTL_MS })).toMatchObject({ type: "github" });
  });

  it("refreshCache re-probes and overwrites; known hosts never touch the cache", async () => {
    const cache = fileForgeDetectionCache(dir), t0 = 1_700_000_000_000;
    await detectForge({ remoteUrl: REMOTE, fetchFn: probeFetch("/api/v1/version").fn, cache, nowMs: t0 });
    const fresh = probeFetch("/api/v4/version");
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: fresh.fn, cache, refreshCache: true, nowMs: t0 + 1 })).toMatchObject({ type: "gitlab" });
    expect(fresh.urls).toHaveLength(1);
    expect(cache.read("https://code.internal.example", t0 + 2)).toMatchObject({ type: "gitlab" });

    const other = mkdtempSync(join(tmpdir(), "owlgate-forge-cache-gh-"));
    try {
      await detectForge({ remoteUrl: "git@github.com:o/r.git", cache: fileForgeDetectionCache(other) });
      expect(existsSync(join(other, "forge-detect-cache.json"))).toBe(false);
    } finally { rmSync(other, { recursive: true, force: true }); }
  });

  it("ignores a corrupt cache file", async () => {
    writeFileSync(join(dir, "forge-detect-cache.json"), "{not json");
    const probe = probeFetch("/api/v1/version");
    expect(await detectForge({ remoteUrl: REMOTE, fetchFn: probe.fn, cache: fileForgeDetectionCache(dir) })).toMatchObject({ type: "gitea" });
  });
});

describe("resolveForgeToken", () => {
  const saved = { ...process.env };
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "owlgate-forge-token-")); });
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    rmSync(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform === "win32")("never lets git credential fill prompt through askpass", () => {
    const marker = join(dir, "asked"), askpass = join(dir, "askpass.sh");
    writeFileSync(askpass, `#!/bin/sh\necho prompted >> "${marker}"\necho secret\n`);
    chmodSync(askpass, 0o755);
    for (const k of Object.keys(process.env)) if (k.startsWith("GIT_CONFIG_") || k === "OWLGATE_FORGE_TOKEN") delete process.env[k];
    Object.assign(process.env, { HOME: dir, XDG_CONFIG_HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_ASKPASS: askpass, SSH_ASKPASS: askpass });
    expect(resolveForgeToken("https://code.internal.example/org/app.git")).toBeNull();
    expect(existsSync(marker)).toBe(false);
  });
});
