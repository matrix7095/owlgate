import { describe, expect, it } from "vitest";
import { extractOriginBase, type FetchLike } from "../../src/adapters/forge/http.js";
import { GitHubForgePort, GitLabForgePort } from "../../src/adapters/forge/status-port.js";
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
