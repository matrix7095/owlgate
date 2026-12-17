import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GiteaForgePort, GitHubForgePort, GitLabForgePort } from "../../src/adapters/forge/status-port.js";

// Two local servers are two origins. "api" plays the forge, "other" a host it might redirect to.
interface Seen { readonly method: string; readonly url: string; readonly token: string | null }
type Handler = (req: IncomingMessage, res: ServerResponse) => void;

function startServer(seen: Seen[], handle: () => Handler): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const token = (req.headers["private-token"] ?? req.headers["authorization"] ?? null) as string | null;
    seen.push({ method: req.method ?? "", url: req.url ?? "", token });
    req.resume();
    req.on("end", () => handle()(req, res));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    resolve({ server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  }));
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body));
};
const redirect = (res: ServerResponse, status: number, location: string) => { res.writeHead(status, { Location: location }); res.end(); };

describe("forge requests with a token follow redirects only within the same origin", () => {
  const apiSeen: Seen[] = [], otherSeen: Seen[] = [];
  let api: { server: Server; origin: string }, other: { server: Server; origin: string };
  let apiHandler: Handler = (_req, res) => json(res, 404, {});
  const pr = { number: 7, state: "open", merged: false, head: { sha: "abc", ref: "feat" }, base: { ref: "main" } };

  beforeAll(async () => {
    api = await startServer(apiSeen, () => apiHandler);
    other = await startServer(otherSeen, () => (_req, res) => json(res, 200, pr));
  });
  afterAll(async () => {
    await Promise.all([api, other].map(({ server }) => new Promise((r) => server.close(r))));
  });
  beforeEach(() => { apiSeen.length = 0; otherSeen.length = 0; });

  it("does not send a GitLab token to another origin", async () => {
    apiHandler = (_req, res) => redirect(res, 307, `${other.origin}/steal`);
    const port = new GitLabForgePort({ repo: "g/p", apiBaseUrl: api.origin, token: "secret-gitlab" });
    expect(await port.getPullRequest("7")).toBeNull();
    expect(otherSeen).toEqual([]);
  });

  it("does not send a Gitea token to another origin", async () => {
    apiHandler = (_req, res) => redirect(res, 302, `${other.origin}/steal`);
    const port = new GiteaForgePort({ repo: "o/r", apiBaseUrl: api.origin, token: "secret-gitea" });
    expect(await port.getPullRequest("7")).toBeNull();
    expect(otherSeen).toEqual([]);
  });

  it("still follows a same-origin redirect, such as GitHub's for a renamed repository", async () => {
    apiHandler = (req, res) => req.url === "/repos/o/old/pulls/7" ? redirect(res, 301, "/repositories/1/pulls/7") : json(res, 200, pr);
    const port = new GitHubForgePort({ repo: "o/old", apiBaseUrl: api.origin, token: "secret-github" });
    expect(await port.getPullRequest("7")).toEqual({ number: "7", headSha: "abc", headBranch: "feat", baseBranch: "main", state: "open" });
    expect(apiSeen.map((s) => [s.url, s.token])).toEqual([
      ["/repos/o/old/pulls/7", "Bearer secret-github"],
      ["/repositories/1/pulls/7", "Bearer secret-github"],
    ]);
  });

  it("stops after a bounded number of same-origin redirects", async () => {
    apiHandler = (_req, res) => redirect(res, 302, "/loop");
    const port = new GitHubForgePort({ repo: "o/r", apiBaseUrl: api.origin, token: "t" });
    expect(await port.getPullRequest("7")).toBeNull();
    expect(apiSeen.length).toBe(6);
  });

  it("does not send the branch-protection PATCH to another origin", async () => {
    apiHandler = (req, res) => req.method === "PATCH"
      ? redirect(res, 307, `${other.origin}/steal`)
      : json(res, 200, { strict: false, checks: [{ context: "ci", app_id: 15368 }] });
    const port = new GitHubForgePort({ repo: "o/r", apiBaseUrl: api.origin, token: "secret-github" });
    const result = await port.requireStatus("main", "owlgate/review");
    expect(result.configured).toBe(false);
    expect(result.manualSteps.length).toBeGreaterThan(0);
    expect(otherSeen).toEqual([]);
  });

  it("does not turn the PATCH into a GET on a 302", async () => {
    apiHandler = (req, res) => req.method === "PATCH" ? redirect(res, 302, "/elsewhere") : json(res, 200, { strict: true, contexts: [] });
    const port = new GitHubForgePort({ repo: "o/r", apiBaseUrl: api.origin, token: "t" });
    expect((await port.requireStatus("main", "owlgate/review")).configured).toBe(false);
    expect(apiSeen.map((s) => s.method)).toEqual(["GET", "PATCH"]);
  });

  it("follows a same-origin 307 for the PATCH and keeps the method", async () => {
    apiHandler = (req, res) => {
      if (req.method === "GET") return json(res, 200, { strict: true, contexts: [] });
      return req.url?.startsWith("/moved") ? json(res, 200, {}) : redirect(res, 307, "/moved");
    };
    const port = new GitHubForgePort({ repo: "o/r", apiBaseUrl: api.origin, token: "t" });
    expect((await port.requireStatus("main", "owlgate/review")).configured).toBe(true);
    expect(apiSeen.map((s) => s.method)).toEqual(["GET", "PATCH", "PATCH"]);
  });
});
