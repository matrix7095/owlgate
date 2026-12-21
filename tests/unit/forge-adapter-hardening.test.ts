import { describe, expect, it } from "vitest";
import { extractOriginBase, type FetchLike } from "../../src/adapters/forge/http.js";
import { GiteaForgePort, GitHubForgePort, GitLabForgePort, githubRequiredChecksBody, OWLGATE_REVIEW_CONTEXT } from "../../src/adapters/forge/status-port.js";
import { parseRepoSlugFromUrl } from "../../src/adapters/git/worktree.js";

interface Call { readonly url: string; readonly method: string; readonly body?: string }
type Reply = { readonly status: number; readonly json?: unknown } | Error;

/** Fake forge: answers by "METHOD path-suffix", records every call. */
function fakeForge(routes: Record<string, Reply>): { fetchFn: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, ...(init?.body !== undefined ? { body: init.body } : {}) });
    const key = Object.keys(routes).find((k) => k.startsWith(`${method} `) && url.endsWith(k.slice(method.length + 1)));
    const reply = key ? routes[key]! : { status: 404 };
    if (reply instanceof Error) throw reply;
    const body = reply.json;
    return {
      ok: reply.status >= 200 && reply.status < 300, status: reply.status,
      json: async () => { if (body === undefined) throw new SyntaxError("Unexpected end of JSON input"); return body; },
      text: async () => "",
    };
  };
  return { fetchFn, calls };
}

const refused = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
const GH_CHECKS = "/repos/o/r/branches/main/protection/required_status_checks";
const GITEA_PROTECTION = "/repos/o/r/branch_protections/main";

describe("forge remote URL parsing", () => {
  it.each([
    ["git@github.com:o/r.git", "https://github.com"],
    ["https://github.com/o/r.git", "https://github.com"],
    ["https://git.example:8443/o/r.git", "https://git.example:8443"],
    ["https://user@git.example:8443/o/r.git", "https://git.example:8443"],
    ["https://user:secret@git.example/o/r.git", "https://git.example"],
    ["ssh://git@git.example/o/r.git", "https://git.example"],
    ["ssh://git@git.example:2222/o/r.git", "https://git.example"],
    ["https://host.example/gitea/o/r.git", "https://host.example/gitea"],
    ["", null],
  ])("extractOriginBase(%j) -> %j", (remote, expected) => {
    expect(extractOriginBase(remote || null)).toBe(expected);
  });

  it.each([
    ["git@github.com:o/r.git", "o/r"],
    ["https://user@git.example:8443/o/r.git", "o/r"],
    ["ssh://git@git.example:2222/o/r.git", "o/r"],
    ["ssh://git@git.example/o/r.git", "o/r"],
  ])("parseRepoSlugFromUrl(%j) -> %j", (remote, expected) => {
    expect(parseRepoSlugFromUrl(remote, "fallback")).toBe(expected);
  });
});

describe("requireStatus keeps the project's existing required checks", () => {
  it("GitHub adds owlgate/review and keeps the other checks, their app pins and the strict setting", async () => {
    const { fetchFn, calls } = fakeForge({
      [`GET ${GH_CHECKS}`]: { status: 200, json: {
        strict: false, contexts: ["ci/build", "lint", "legacy", 7],
        checks: [{ context: "ci/build", app_id: 15368 }, { context: "lint", app_id: null }, { app_id: 2 }, "x"],
      } },
      [`PATCH ${GH_CHECKS}`]: { status: 200, json: {} },
    });
    const res = await new GitHubForgePort({ repo: "o/r", token: "t", fetchFn }).requireStatus("main", OWLGATE_REVIEW_CONTEXT);
    expect(res).toEqual({ configured: true, manualSteps: [] });
    const patch = calls.find((c) => c.method === "PATCH");
    expect(JSON.parse(patch?.body ?? "{}")).toEqual({
      strict: false,
      checks: [
        { context: "ci/build", app_id: 15368 },
        { context: "lint", app_id: -1 },
        { context: "legacy", app_id: -1 },
        { context: OWLGATE_REVIEW_CONTEXT, app_id: -1 },
      ],
    });
  });

  it("GitHub keeps an existing owlgate/review pin and defaults strict to on only when the setting is missing", () => {
    expect(githubRequiredChecksBody({ strict: true, checks: [{ context: OWLGATE_REVIEW_CONTEXT, app_id: 42 }] }, OWLGATE_REVIEW_CONTEXT))
      .toEqual({ strict: true, checks: [{ context: OWLGATE_REVIEW_CONTEXT, app_id: 42 }] });
    expect(githubRequiredChecksBody({}, OWLGATE_REVIEW_CONTEXT))
      .toEqual({ strict: true, checks: [{ context: OWLGATE_REVIEW_CONTEXT, app_id: -1 }] });
  });

  it("Gitea adds owlgate/review to the existing status check contexts", async () => {
    const { fetchFn, calls } = fakeForge({
      [`GET ${GITEA_PROTECTION}`]: { status: 200, json: { status_check_contexts: ["ci", OWLGATE_REVIEW_CONTEXT] } },
      [`PATCH ${GITEA_PROTECTION}`]: { status: 200, json: {} },
    });
    const res = await new GiteaForgePort({ apiBaseUrl: "https://git.local/api/v1", repo: "o/r", token: "t", fetchFn }).requireStatus("main", OWLGATE_REVIEW_CONTEXT);
    expect(res.configured).toBe(true);
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")?.body ?? "{}")).toEqual({ enable_status_check: true, status_check_contexts: ["ci", OWLGATE_REVIEW_CONTEXT] });
  });

  it.each<[string, Reply]>([
    ["a server error", { status: 502 }],
    ["a network error", refused()],
    ["a body that is not JSON", { status: 200 }],
    ["no protection yet", { status: 404 }],
  ])("never sends a PATCH that could overwrite checks it could not read (%s)", async (_name, reply) => {
    const { fetchFn, calls } = fakeForge({ [`GET ${GH_CHECKS}`]: reply, [`PATCH ${GH_CHECKS}`]: { status: 200, json: {} } });
    const res = await new GitHubForgePort({ repo: "o/r", token: "t", fetchFn }).requireStatus("main", OWLGATE_REVIEW_CONTEXT);
    expect(res.configured).toBe(false);
    expect(res.manualSteps[0]).toContain(OWLGATE_REVIEW_CONTEXT);
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
  });

  it("falls back to manual steps instead of throwing when the PATCH request fails", async () => {
    const { fetchFn } = fakeForge({ [`GET ${GITEA_PROTECTION}`]: { status: 200, json: {} }, [`PATCH ${GITEA_PROTECTION}`]: refused() });
    const res = await new GiteaForgePort({ apiBaseUrl: "https://git.local/api/v1", repo: "o/r", token: "t", fetchFn }).requireStatus("main", OWLGATE_REVIEW_CONTEXT);
    expect(res.configured).toBe(false);
    expect(res.manualSteps).toHaveLength(1);
  });
});

describe("getPullRequest answers null instead of throwing", () => {
  it("only exposes a sync base for an identified open pull request", async () => {
    for (const fields of [{ number: 7, state: "open" }, { number: 7 }, { state: "open" }]) {
      const gh = fakeForge({ "GET /repos/o/r/pulls/7": { status: 200, json: { ...fields, head: { sha: "abc" }, base: { ref: "main", sha: "def" } } } });
      const pr = await new GitHubForgePort({ repo: "o/r", fetchFn: gh.fetchFn }).getPullRequest("7");
      expect(pr?.baseSha).toBe(fields.number && fields.state ? "def" : undefined);
    }
  });

  it("maps a GitHub pull request and a GitLab merge request", async () => {
    const gh = fakeForge({ "GET /repos/o/r/pulls/7": { status: 200, json: { number: 7, merged: true, head: { sha: "abc", ref: "feat" }, base: { ref: "main" } } } });
    expect(await new GitHubForgePort({ repo: "o/r", fetchFn: gh.fetchFn }).getPullRequest("7"))
      .toEqual({ number: "7", headSha: "abc", headBranch: "feat", baseBranch: "main", state: "merged" });
    const gl = fakeForge({ "GET /projects/g%2Fp/merge_requests/3": { status: 200, json: { iid: 3, sha: "def", source_branch: "f", target_branch: "main", state: "closed" } } });
    expect(await new GitLabForgePort({ repo: "g/p", fetchFn: gl.fetchFn }).getPullRequest("3"))
      .toEqual({ number: "3", headSha: "def", headBranch: "f", baseBranch: "main", state: "closed" });
  });

  it.each<[string, Reply]>([
    ["a network error", refused()],
    ["a body that is not JSON", { status: 200 }],
    ["HTTP 404", { status: 404 }],
  ])("returns null on %s", async (_name, reply) => {
    const { fetchFn } = fakeForge({ "GET /repos/o/r/pulls/7": reply });
    await expect(new GitHubForgePort({ repo: "o/r", fetchFn }).getPullRequest("7")).resolves.toBeNull();
    const gl = fakeForge({ "GET /projects/g%2Fp/merge_requests/7": reply });
    await expect(new GitLabForgePort({ repo: "g/p", fetchFn: gl.fetchFn }).getPullRequest("7")).resolves.toBeNull();
  });
});
