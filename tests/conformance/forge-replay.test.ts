import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_FORGE_PROBE_TIMEOUT_MS,
  DEFAULT_FORGE_TIMEOUT_MS,
  defaultFetch,
  detectForge,
  GenericGitForgePort,
  GiteaForgePort,
  GitHubForgePort,
  GitLabForgePort,
  OWLGATE_REVIEW_CONTEXT,
  type FetchLike,
} from "../../src/adapters/forge/index.js";

function makeFakeFetch(
  handler: (url: string, init?: RequestInit) => { status: number; body: unknown },
): {
  readonly calls: Array<{ readonly url: string; readonly method: string; readonly body?: unknown }>;
  readonly fetchFn: FetchLike;
} {
  const calls: Array<{ readonly url: string; readonly method: string; readonly body?: unknown }> = [];
  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    const parsedBody =
      typeof init?.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, ...(parsedBody !== undefined ? { body: parsedBody } : {}) });
    const res = handler(url, init);
    return new Response(JSON.stringify(res.body), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  };
  return { calls, fetchFn };
}

describe("ForgePort v1 conformance (GitHub, GitLab, Gitea, GenericGit)", () => {
  const sha = "1234567890abcdef1234567890abcdef12345678";

  it("GitHubForgePort writes & reads commit statuses via /statuses/{sha} (never check-runs)", async () => {
    const { calls, fetchFn } = makeFakeFetch((url, init) => {
      if (init?.method === "POST" && url.endsWith(`/statuses/${sha}`)) {
        return { status: 201, body: { state: "success", context: OWLGATE_REVIEW_CONTEXT } };
      }
      if (url.endsWith(`/commits/${sha}/status`)) {
        return {
          status: 200,
          body: {
            statuses: [
              { context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS (rev-1)" },
            ],
          },
        };
      }
      if (url.endsWith("/pulls/42")) {
        return {
          status: 200,
          body: { number: 42, base: { ref: "main" }, head: { ref: "feat/x", sha }, html_url: "https://github.com/o/r/pull/42" },
        };
      }
      return { status: 404, body: { message: "not found" } };
    });

    const gh = new GitHubForgePort({
      apiBaseUrl: "https://api.github.com",
      repo: "o/r",
      token: "ghp_test",
      fetchFn,
    });
    expect(gh.kind).toBe("github");
    const setRes = await gh.setCommitStatus({
      sha,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "success",
      description: "PASS (rev-1)",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://api.github.com/repos/o/r/statuses/${sha}`);
    expect(calls[0]?.url).not.toContain("check-runs");

    const pr = await gh.getPullRequest("42");
    expect(pr?.baseBranch).toBe("main");
  });

  it("GitLabForgePort writes & reads commit statuses via /projects/:id/statuses/:sha", async () => {
    const { calls, fetchFn } = makeFakeFetch((url, init) => {
      if (init?.method === "POST" && url.includes(`/statuses/${sha}`)) {
        return { status: 201, body: { status: "success", name: OWLGATE_REVIEW_CONTEXT } };
      }
      if (url.includes(`/repository/commits/${sha}/statuses`)) {
        return {
          status: 200,
          body: [{ name: OWLGATE_REVIEW_CONTEXT, status: "failed", description: "BLOCK" }],
        };
      }
      return { status: 404, body: {} };
    });

    const gl = new GitLabForgePort({
      apiBaseUrl: "https://gitlab.example.com/api/v4",
      repo: "grp/app",
      token: "glpat_test",
      fetchFn,
    });
    expect(gl.kind).toBe("gitlab");
    const setRes = await gl.setCommitStatus({
      sha,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "failure",
      description: "BLOCK",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://gitlab.example.com/api/v4/projects/grp%2Fapp/statuses/${sha}`);
  });

  it("GiteaForgePort writes commit statuses via /repos/:owner/:repo/statuses/:sha", async () => {
    const { calls, fetchFn } = makeFakeFetch((url, init) => {
      if (init?.method === "POST" && url.endsWith(`/statuses/${sha}`)) {
        return { status: 201, body: { status: "success", context: OWLGATE_REVIEW_CONTEXT } };
      }
      if (url.endsWith(`/commits/${sha}/status`)) {
        return {
          status: 200,
          body: { statuses: [{ context: OWLGATE_REVIEW_CONTEXT, status: "pending", description: "running" }] },
        };
      }
      return { status: 404, body: {} };
    });

    const gt = new GiteaForgePort({
      apiBaseUrl: "https://git.local/api/v1",
      repo: "team/svc",
      token: "gt_test",
      fetchFn,
    });
    expect(gt.kind).toBe("gitea");
    const setRes = await gt.setCommitStatus({
      sha,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "pending",
      description: "running",
    });
    expect(setRes.ok).toBe(true);
    expect(calls[0]?.url).toBe(`https://git.local/api/v1/repos/team/svc/statuses/${sha}`);
  });

  it("GenericGitForgePort reports unsupported cleanly without network calls", async () => {
    const gen = new GenericGitForgePort();
    expect(gen.kind).toBe("generic-git");
    const setRes = await gen.setCommitStatus({
      sha,
      context: OWLGATE_REVIEW_CONTEXT,
      state: "success",
      description: "PASS",
    });
    expect(setRes.ok).toBe(false);
    expect((await gen.requireStatus("main", OWLGATE_REVIEW_CONTEXT)).configured).toBe(false);
  });

  it("detectForge passes 3s probe timeout, cancels unread probe bodies, and falls back to generic-git when probes hang", async () => {
    expect(DEFAULT_FORGE_TIMEOUT_MS).toBe(10_000);
    expect(DEFAULT_FORGE_PROBE_TIMEOUT_MS).toBe(3_000);
    const cancelled: string[] = [], timeouts: Array<number | undefined> = [];
    const fetchFn: FetchLike = async (url, init) => {
      timeouts.push(init?.timeoutMs);
      if (url.endsWith("/api/v4/version")) throw new DOMException("Probe timed out", "TimeoutError");
      const ok = url.endsWith("/api/v1/version");
      return { ok, status: ok ? 200 : 404, bodyUsed: false, body: { cancel: async () => { cancelled.push(url); } }, json: async () => ({}), text: async () => "" };
    };
    expect(await detectForge({ remoteUrl: "https://code.internal.example/org/app.git", fetchFn })).toEqual({
      type: "gitea", baseUrl: "https://code.internal.example", apiBaseUrl: "https://code.internal.example/api/v1", source: "http_probe",
    });
    expect(timeouts).toEqual([3_000, 3_000]);
    expect(cancelled).toEqual(["https://code.internal.example/api/v1/version"]);

    const sockets = new Set<import("node:net").Socket>();
    const srv = createServer((_req, _res) => {});
    srv.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const { port } = srv.address() as { port: number };
      await expect(defaultFetch(50)(`http://127.0.0.1:${port}/hang`)).rejects.toThrow();
      const fallback = await detectForge({ remoteUrl: `http://127.0.0.1:${port}/org/repo.git`, probeTimeoutMs: 40 });
      expect(fallback).toEqual({ type: "generic-git", baseUrl: `http://127.0.0.1:${port}`, apiBaseUrl: null, source: "fallback" });
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it("retries commit status POSTs only on proven pre-send connect failures or within-budget 429, never replaying lost-reply/5xx or shortening Retry-After", async () => {
    // 1. Real loopback HTTP server: lost-reply (server receives POST then drops socket) must NOT replay (arrivals === 1)
    let lostReplyArrivals = 0;
    const seenAgents: Array<string | undefined> = [];
    const lostReplySrv = createServer((req, _res) => {
      seenAgents.push(req.headers["user-agent"]);
      req.on("data", () => {});
      req.on("end", () => {
        lostReplyArrivals += 1;
        req.socket.destroy();
      });
    });
    await new Promise<void>((r) => lostReplySrv.listen(0, "127.0.0.1", r));
    try {
      const { port } = lostReplySrv.address() as { port: number };
      const base = `http://127.0.0.1:${port}`;
      for (const forge of [
        new GitHubForgePort({ apiBaseUrl: base, repo: "o/r", token: "tok", retryDelayMs: 0 }),
        new GitLabForgePort({ apiBaseUrl: base, repo: "o/r", token: "tok", retryDelayMs: 0 }),
        new GiteaForgePort({ apiBaseUrl: base, repo: "o/r", token: "tok", retryDelayMs: 0 }),
      ]) {
        const before = lostReplyArrivals;
        const res = await forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
        expect(res.ok).toBe(false);
        expect(res.message).toContain("UND_ERR_SOCKET");
        expect(lostReplyArrivals - before).toBe(1);
      }
      expect(seenAgents[0]).toBe("owlgate");
    } finally {
      await new Promise<void>((r) => lostReplySrv.close(() => r()));
    }

    // 2. Real loopback HTTP server: 307 redirect to a closed port must fail on redirect (arrivals === 1, never follow or replay)
    const closedSrv = createServer();
    await new Promise<void>((r) => closedSrv.listen(0, "127.0.0.1", r));
    const closedPort = (closedSrv.address() as { port: number }).port;
    await new Promise<void>((r) => closedSrv.close(() => r()));
    let redirectArrivals = 0;
    const redirectSrv = createServer((req, res) => {
      redirectArrivals += 1;
      req.resume();
      res.writeHead(307, { location: `http://127.0.0.1:${closedPort}/target` });
      res.end();
    });
    await new Promise<void>((r) => redirectSrv.listen(0, "127.0.0.1", r));
    try {
      const { port } = redirectSrv.address() as { port: number };
      const ghRedir = new GitHubForgePort({ apiBaseUrl: `http://127.0.0.1:${port}`, repo: "o/r", token: "tok", retryDelayMs: 0 });
      const redirRes = await ghRedir.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      expect(redirRes.ok).toBe(false);
      expect(redirectArrivals).toBe(1);
    } finally {
      await new Promise<void>((r) => redirectSrv.close(() => r()));
    }

    // 3. Real loopback HTTP server: refused-then-online (ECONNREFUSED -> server comes up -> 201) recovers with 1 server arrival
    let onlineArrivals = 0;
    const probeSrv = createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const reservedPort = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));
    const onlineSrv = createServer((req, res) => {
      onlineArrivals += 1;
      req.resume();
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ state: "success" }));
    });
    const baseFetch = defaultFetch();
    let refusedOnce = false;
    const ghRecover = new GitHubForgePort({
      apiBaseUrl: `http://127.0.0.1:${reservedPort}`, repo: "o/r", token: "tok", retryDelayMs: 10,
      fetchFn: async (url, init) => {
        try {
          return await baseFetch(url, init);
        } catch (err) {
          if (!refusedOnce) {
            refusedOnce = true;
            await new Promise<void>((r) => onlineSrv.listen(reservedPort, "127.0.0.1", r));
          }
          throw err;
        }
      },
    });
    try {
      expect(await ghRecover.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" })).toEqual({ ok: true });
      expect(refusedOnce).toBe(true);
      expect(onlineArrivals).toBe(1);
    } finally {
      await new Promise<void>((r) => onlineSrv.close(() => r()));
    }

    // 3. Proven pre-send connect failures (EAI_AGAIN, UND_ERR_CONNECT_TIMEOUT, AggregateError of ECONNREFUSED) retry & recover
    let connectAttempts = 0;
    const timeouts: Array<number | undefined> = [];
    const glConnect = new GitLabForgePort({
      repo: "grp/app", token: "gl_tok", retryDelayMs: 0,
      fetchFn: async (_url, init) => {
        connectAttempts += 1;
        timeouts.push(init?.timeoutMs);
        if (connectAttempts === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "EAI_AGAIN" } });
        if (connectAttempts === 2) {
          const agg = new AggregateError([Object.assign(new Error("refused"), { code: "ECONNREFUSED" })], "all refused");
          throw Object.assign(new TypeError("fetch failed"), { cause: agg });
        }
        return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
      },
    });
    expect(await glConnect.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" })).toEqual({ ok: true });
    expect(connectAttempts).toBe(3);
    expect(timeouts.every((t) => typeof t === "number" && t > 0 && t <= DEFAULT_FORGE_TIMEOUT_MS)).toBe(true);

    // 4. Plain 5xx (500/502/503), 403, 404, unknown TimeoutError, ECONNRESET, and ERR_INVALID_URL do NOT replay (1 attempt each)
    for (const status of [403, 404, 500, 502, 503]) {
      let attempts = 0;
      const gh = new GitHubForgePort({
        repo: "o/r", token: "tok", retryDelayMs: 0,
        fetchFn: async () => { attempts += 1; return { ok: false, status, json: async () => ({}), text: async () => `err ${status}` }; },
      });
      const res = await gh.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      expect(res.ok).toBe(false);
      expect(res.message).toContain(`HTTP ${status}`);
      expect(attempts).toBe(1);
    }
    for (const err of [
      new DOMException("Timed out", "TimeoutError"),
      Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }),
      Object.assign(new TypeError("Failed to parse URL"), { cause: { code: "ERR_INVALID_URL" } }),
    ]) {
      let attempts = 0;
      const gt = new GiteaForgePort({
        apiBaseUrl: "https://git.local/api/v1", repo: "o/r", token: "tok", retryDelayMs: 0,
        fetchFn: async () => { attempts += 1; throw err; },
      });
      const res = await gt.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      expect(res.ok).toBe(false);
      expect(attempts).toBe(1);
    }

    // 5. HTTP 429: require explicit Retry-After within budget; reject missing or over-budget Retry-After without retrying
    let longRlCalls = 0;
    for (const forge of [
      new GitHubForgePort({ repo: "o/r", token: "tok", retryDelayMs: 0, fetchFn: async () => { longRlCalls += 1; return { ok: false, status: 429, headers: new Headers({ "retry-after": "60" }), json: async () => ({}), text: async () => "rate limited" }; } }),
      new GitLabForgePort({ repo: "o/r", token: "tok", retryDelayMs: 0, fetchFn: async () => { longRlCalls += 1; return { ok: false, status: 429, headers: new Headers({ "retry-after": "60" }), json: async () => ({}), text: async () => "rate limited" }; } }),
      new GiteaForgePort({ apiBaseUrl: "https://git.local/api/v1", repo: "o/r", token: "tok", retryDelayMs: 0, fetchFn: async () => { longRlCalls += 1; return { ok: false, status: 429, headers: new Headers({ "retry-after": "60" }), json: async () => ({}), text: async () => "rate limited" }; } }),
      new GitHubForgePort({ repo: "o/r", token: "tok", retryDelayMs: 0, fetchFn: async () => { longRlCalls += 1; return { ok: false, status: 429, headers: new Headers(), json: async () => ({}), text: async () => "rate limited without retry-after" }; } }),
    ]) {
      longRlCalls = 0;
      const res = await forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      expect(res.ok).toBe(false);
      expect(res.message).toContain("HTTP 429");
      expect(longRlCalls).toBe(1);
    }

    vi.useFakeTimers();
    try {
      let shortRlAttempts = 0;
      const cancelled: number[] = [];
      const ghShortRl = new GitHubForgePort({
        repo: "o/r", token: "tok", retryDelayMs: 250,
        fetchFn: async () => {
          shortRlAttempts += 1;
          if (shortRlAttempts === 1) {
            return {
              ok: false, status: 429, bodyUsed: false,
              headers: new Headers({ "retry-after": "3" }),
              body: { cancel: async () => { cancelled.push(shortRlAttempts); } },
              json: async () => ({}), text: async () => "rate limited",
            };
          }
          return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
        },
      });
      const shortPromise = ghShortRl.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      await vi.advanceTimersByTimeAsync(2_999);
      expect(shortRlAttempts).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await shortPromise).toEqual({ ok: true });
      expect(shortRlAttempts).toBe(2);
      expect(cancelled).toEqual([1]);

      // Connect timeout consuming 10s leaves <=5s budget for the single bounded retry instead of 30s
      let slowAttempts = 0;
      const slowTimeouts: Array<number | undefined> = [];
      const ghSlow = new GitHubForgePort({
        repo: "o/r", token: "tok", retryDelayMs: 250,
        fetchFn: async (_url, init) => {
          slowAttempts += 1;
          slowTimeouts.push(init?.timeoutMs);
          await new Promise((r) => setTimeout(r, init?.timeoutMs ?? DEFAULT_FORGE_TIMEOUT_MS));
          throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
        },
      });
      const slowPromise = ghSlow.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
      await vi.advanceTimersByTimeAsync(20_000);
      const slowRes = await slowPromise;
      expect(slowRes.ok).toBe(false);
      expect(slowAttempts).toBe(2);
      expect(slowTimeouts[0]).toBe(10_000);
      expect(slowTimeouts[1]).toBeLessThanOrEqual(5_000);

      // Delayed wakeup (e.g., process suspend / 16s jump during retry sleep) must recheck budget before retrying
      // and return the prior failure without issuing a second POST for both 429 and ECONNREFUSED across all 3 adapters.
      for (const scenario of ["429", "refusal"] as const) {
        for (const makeForge of [
          (fetchFn: FetchLike) => new GitHubForgePort({ repo: "o/r", token: "tok", retryDelayMs: 250, fetchFn }),
          (fetchFn: FetchLike) => new GitLabForgePort({ repo: "o/r", token: "tok", retryDelayMs: 250, fetchFn }),
          (fetchFn: FetchLike) => new GiteaForgePort({ apiBaseUrl: "https://git.local/api/v1", repo: "o/r", token: "tok", retryDelayMs: 250, fetchFn }),
        ]) {
          let calls = 0;
          const forge = makeForge(async () => {
            calls += 1;
            if (calls === 1) {
              if (scenario === "429") {
                return { ok: false, status: 429, headers: new Headers({ "retry-after": "1" }), json: async () => ({}), text: async () => "rate limited" };
              }
              throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
            }
            return { ok: true, status: 201, json: async () => ({}), text: async () => "" };
          });
          const pending = forge.setCommitStatus({ sha, context: OWLGATE_REVIEW_CONTEXT, state: "success", description: "PASS" });
          await Promise.resolve();
          vi.setSystemTime(Date.now() + 16_000);
          await vi.advanceTimersByTimeAsync(1_500);
          const res = await pending;
          expect(res.ok).toBe(false);
          expect(res.message).toContain(scenario === "429" ? "HTTP 429" : "ECONNREFUSED");
          expect(calls).toBe(1);
        }
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
