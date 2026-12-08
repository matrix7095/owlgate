import { describe, expect, it } from "vitest";
import {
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

    const got = await gh.getCommitStatus(sha, OWLGATE_REVIEW_CONTEXT);
    expect(got?.state).toBe("success");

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

    const got = await gl.getCommitStatus(sha, OWLGATE_REVIEW_CONTEXT);
    expect(got?.state).toBe("failure");
  });

  it("GiteaForgePort writes & reads commit statuses via /repos/:owner/:repo/statuses/:sha", async () => {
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

    const got = await gt.getCommitStatus(sha, OWLGATE_REVIEW_CONTEXT);
    expect(got?.state).toBe("pending");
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
    expect(await gen.getCommitStatus(sha, OWLGATE_REVIEW_CONTEXT)).toBeNull();
    expect((await gen.requireStatus("main", OWLGATE_REVIEW_CONTEXT)).configured).toBe(false);
  });
});
