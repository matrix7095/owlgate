import { describe, expect, it, vi } from "vitest";
import { extractOriginBase, type FetchLike } from "../../src/adapters/forge/http.js";
import { GiteaForgePort, GitHubForgePort, GitLabForgePort, resolveRepoForgePort } from "../../src/adapters/forge/status-port.js";
import { parseRepoSlugFromUrl } from "../../src/adapters/git/index.js";
import { planProject } from "../helpers/plan-project.js";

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

it.each(["https://gitlab.com/", "ssh://git@gitlab.com/", "git@gitlab.com:"])("binds review and status to the full GitLab subgroup for %s", async prefix => {
  const cleanup: (() => void)[] = [];
  vi.stubEnv("OWLGATE_FORGE_TOKEN", "fixture");
  try {
    const p = planProject(cleanup);
    p.git("config", "remote.origin.url", prefix + "group/team/app.git");
    const head = p.commit({ "src/b.ts": "b\n" });
    const project = "https://gitlab.com/api/v4/projects/group%2Fteam%2Fapp";
    const { fetchFn, calls } = fakeForge({
      [`GET ${project}/merge_requests/7`]: { status: 200, json: { iid: 7, target_branch: "main" } },
      [`POST ${project}/statuses/${head}`]: { status: 201 },
    });
    p.ctx.forge = (await resolveRepoForgePort(p.root, fetchFn)).forge;
    const review = (path: string) => p.run(["review", "--pr", `https://gitlab.com/${path}/-/merge_requests/7`]);
    expect(await review("team/app")).toMatchObject({ exit: 2, result: "BASE_UNRESOLVABLE", dispatched: 0 });
    expect(calls).toHaveLength(0);
    expect(await review("group/team/app")).toMatchObject({ result: "PASS", dispatched: 1 });
    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      `GET ${project}/merge_requests/7`, `POST ${project}/statuses/${head}`, `POST ${project}/statuses/${head}`,
    ]);
  } finally {
    vi.unstubAllEnvs();
    for (const fn of cleanup) fn();
  }
});

describe("getPullRequest answers null instead of throwing", () => {
  it("resolves repository web links through the configured numeric API endpoints", async () => {
    const { fetchFn, calls } = fakeForge({
      "GET /repos/o/r/pulls/7": { status: 200, json: { number: 7, base: { ref: "release" } } },
      "GET /projects/o%2Fr/merge_requests/7": { status: 200, json: { iid: 7, target_branch: "release" } },
    });
    const options = { repo: "o/r", fetchFn };
    for (const [port, link] of [
      [new GitHubForgePort(options), "https://github.com/o/r/pull/7?view=1#discussion"],
      [new GitLabForgePort(options), "https://gitlab.com/o/r/-/merge_requests/7"],
      [new GiteaForgePort({ ...options, apiBaseUrl: "https://git.example:8443/team/api/v1" }), "https://git.example:8443/team/o/r/pulls/7/"],
    ] as const) {
      expect(await port.getPullRequest(link)).toMatchObject({ number: "7", baseBranch: "release" });
    }
    expect(calls.map(c => c.url)).toEqual([
      "https://api.github.com/repos/o/r/pulls/7",
      "https://gitlab.com/api/v4/projects/o%2Fr/merge_requests/7",
      "https://git.example:8443/team/api/v1/repos/o/r/pulls/7",
    ]);
  });

  it("rejects unrelated or malformed links before lookup and rejects another PR in the response", async () => {
    const { fetchFn, calls } = fakeForge({ "GET /repos/o/r/pulls/7": { status: 200, json: { number: 8, base: { ref: "main" } } } });
    const port = new GitHubForgePort({ repo: "o/r", fetchFn });
    for (const ref of ["https://other.example/o/r/pull/7", "https://github.com/o/other/pull/7", "https://github.com/o/r/issues/7", "7/extra", "0"]) {
      expect(await port.getPullRequest(ref)).toBeNull();
    }
    expect(calls).toHaveLength(0);
    expect(await port.getPullRequest("7")).toBeNull();
  });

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
