import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createForgeAdapter,
  detectForge,
  type FetchLike,
} from "../../src/adapters/forge/index.js";
import {
  discoverOrcaModelCatalog,
  mergeWorktreeBadgeComment,
} from "../../src/adapters/orca-cli/index.js";

const TRANSCRIPTS = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests", "fixtures", "forge-transcripts", "replay-transcripts.json"),
    "utf8",
  ),
) as Record<string, Record<string, unknown>>;

function makeReplayFetch(routes: Record<string, { status: number; body: unknown }>): FetchLike {
  return async (url) => {
    for (const [pattern, response] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        return {
          ok: response.status >= 200 && response.status < 300,
          status: response.status,
          json: async () => response.body,
          text: async () => JSON.stringify(response.body),
        };
      }
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ message: "not found" }),
      text: async () => "not found",
    };
  };
}

describe("Forge HTTP Transcript Replay & Orca Transcript Replay (6.5)", () => {
  it("detects GitHub, GitLab (subpath), Gitea/Forgejo, GHES, and generic-git accurately", async () => {
    const gh = await detectForge({ remoteUrl: "https://github.com/matrix7095/owlgate.git" });
    expect(gh.type).toBe("github");

    const glSubpath = await detectForge({
      remoteUrl: "https://git.corp/gitlab/team/app.git",
      fetchFn: makeReplayFetch({
        "https://git.corp/gitlab/api/v4/version": {
          status: 200,
          body: TRANSCRIPTS["gitlab"]!["versionResponse"],
        },
      }),
    });
    expect(glSubpath.type).toBe("gitlab");
    expect(glSubpath.apiBaseUrl).toBe("https://git.corp/gitlab/api/v4");

    const gitea = await detectForge({
      remoteUrl: "https://forge.internal/org/repo.git",
      fetchFn: makeReplayFetch({
        "https://forge.internal/api/v1/version": {
          status: 200,
          body: TRANSCRIPTS["gitea"]!["versionResponse"],
        },
      }),
    });
    expect(gitea.type).toBe("gitea");

    const ghes = await detectForge({
      remoteUrl: "https://github.corp/org/repo.git",
      fetchFn: makeReplayFetch({
        "https://github.corp/api/v3/meta": {
          status: 200,
          body: TRANSCRIPTS["ghes"]!["metaResponse"],
        },
      }),
    });
    expect(ghes.type).toBe("github");
    expect(ghes.apiBaseUrl).toBe("https://github.corp/api/v3");

    const bare = await detectForge({
      remoteUrl: "ssh://git@bare.internal/srv/repo.git",
      fetchFn: makeReplayFetch({}),
    });
    expect(bare.type).toBe("generic-git");
  });

  it("replays GitHub, GitLab, and Gitea PR read, conditional merge, and issue creation", async () => {
    const ghAdapter = createForgeAdapter({
      type: "github",
      repoSlug: "org/repo",
      baseUrl: "https://github.com",
      token: "t1",
      fetchFn: makeReplayFetch({
        "/repos/org/repo/pulls/42/merge": { status: 200, body: TRANSCRIPTS["github"]!["mergeResponse"] },
        "/repos/org/repo/pulls/42": { status: 200, body: TRANSCRIPTS["github"]!["pullRequest"] },
        "/repos/org/repo/issues": { status: 201, body: TRANSCRIPTS["github"]!["issueResponse"] },
      }),
    });
    const pr = await ghAdapter.getPullRequest("42");
    expect(pr?.merged).toBe(true);
    expect(
      (await ghAdapter.mergePullRequest({ prRef: "42", expectedHeadSha: "a".repeat(40), strategy: "squash" }))
        .submitted,
    ).toBe(true);
    expect(
      (await ghAdapter.createFollowUpIssue({ title: "Follow up", body: "x", dedupeKey: "k1" })).url,
    ).toContain("/issues/99");

    const glAdapter = createForgeAdapter({
      type: "gitlab",
      repoSlug: "org/repo",
      baseUrl: "https://gitlab.corp",
      token: "t2",
      fetchFn: makeReplayFetch({
        "/merge_requests/17/merge": { status: 200, body: { state: "merged" } },
        "/merge_requests/17": { status: 200, body: TRANSCRIPTS["gitlab"]!["mergeRequest"] },
        "/issues": { status: 201, body: TRANSCRIPTS["gitlab"]!["issueResponse"] },
      }),
    });
    expect((await glAdapter.getPullRequest("17"))?.merged).toBe(true);

    const giteaAdapter = createForgeAdapter({
      type: "gitea",
      repoSlug: "org/repo",
      baseUrl: "https://git.corp",
      token: "t3",
      fetchFn: makeReplayFetch({
        "/repos/org/repo/pulls/7/merge": { status: 200, body: {} },
        "/repos/org/repo/pulls/7": { status: 200, body: TRANSCRIPTS["gitea"]!["pullRequest"] },
        "/repos/org/repo/issues": { status: 201, body: TRANSCRIPTS["gitea"]!["issueResponse"] },
      }),
    });
    expect((await giteaAdapter.getPullRequest("7"))?.merged).toBe(true);
  });

  it("replays recorded real orca 1.4.290 CLI transcripts and preserves worktree comments", () => {
    const installedRaw = readFileSync(
      join(process.cwd(), "tests", "fixtures", "orca-transcripts", "agent-installed-1.4.290.json"),
      "utf8",
    );
    const modelsRaw = readFileSync(
      join(process.cwd(), "tests", "fixtures", "orca-transcripts", "agent-models-claude-1.4.290.json"),
      "utf8",
    );
    const catalog = discoverOrcaModelCatalog(undefined, (args) => {
      if (args.includes("installed")) return installedRaw;
      if (args.includes("models") && args.includes("claude")) return modelsRaw;
      return null;
    });
    expect(catalog.length).toBe(3);
    expect(catalog.every((c) => c.family === "claude")).toBe(true);

    expect(mergeWorktreeBadgeComment("working on auth refactor", "🛡 QA R2")).toBe(
      "[owlgate: 🛡 QA R2] working on auth refactor",
    );
    expect(mergeWorktreeBadgeComment("[owlgate: 🛡 QA R1] my custom note", "✅ Ready")).toBe(
      "[owlgate: ✅ Ready] my custom note",
    );
  });
});
