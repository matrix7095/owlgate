import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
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
});
