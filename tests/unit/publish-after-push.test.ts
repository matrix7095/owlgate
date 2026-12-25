import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubForgePort } from "../../src/adapters/forge/status-port.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { ForgePort } from "../../src/ports/forge.js";
import { publishAfterPush, type PushedReview } from "../../src/usecases/push/after-push.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { vi.useRealTimers(); while (cleanup.length) cleanup.pop()!(); });
const HTTPS = "https://github.com/acme/app.git", SSH = "git@github.com:acme/app.git", FORK = "https://github.com/someone/app.git";

async function reviewed() {
  const p = planProject(cleanup);
  p.git("remote", "add", "origin", HTTPS);
  const headSha = p.commit({ "src/a.ts": "changed\n" });
  expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
  p.statuses.length = 0;
  return { p, headSha };
}
type Project = Awaited<ReturnType<typeof reviewed>>["p"];

/** What the pre-push hook would publish later. */
async function push(p: Project, args: readonly string[], over: { env?: object; ref?: string; stdinText?: string } = {}): Promise<PushedReview[]> {
  const started: PushedReview[] = [], line = `refs/heads/feature ${p.git("rev-parse", "HEAD")} ${over.ref ?? "refs/heads/feature"} ${"0".repeat(40)}\n`;
  const res = await runCli(["check-push", "--stdin", ...args, "--json"], { ...p.ctx, env: { ...p.ctx.env, ...over.env }, stdinText: over.stdinText ?? line, startAfterPush: (x) => { started.push(x); } });
  expect(res.exitCode).toBe(0);
  return started;
}

describe("which push gets its status by itself", () => {
  it("is a reviewed HEAD that goes to a branch of origin, also over another protocol", async () => {
    const { p, headSha } = await reviewed();
    for (const url of [HTTPS, SSH, "https://user:secret@github.com/acme/app.git"]) {
      expect(await push(p, ["origin", url])).toEqual([{ repoRoot: p.root, ref: "refs/heads/feature", headSha, origin: "github.com/acme/app" }]);
    }
  });

  it("is none for another repository, an unknown target, a tag, a worker or an unreviewed commit", async () => {
    const { p } = await reviewed();
    expect(await push(p, ["origin", FORK])).toEqual([]); // remote.origin.pushurl
    expect(await push(p, ["fork", HTTPS])).toEqual([]);
    expect(await push(p, ["origin"])).toEqual([]);
    expect(await push(p, [])).toEqual([]); // Lefthook
    expect(await push(p, ["origin", HTTPS], { stdinText: "" })).toEqual([]);
    expect(await push(p, ["origin", HTTPS], { ref: "refs/tags/v1" })).toEqual([]);
    expect(await push(p, ["origin", HTTPS], { env: { OWLGATE_ACTIVE: "1" } })).toEqual([]);
    p.commit({ "src/a.ts": "changed again\n" });
    expect(await push(p, ["origin", HTTPS])).toEqual([]);
    expect(await p.run(["review", "--skip", "--reason", "the owner said so"])).toMatchObject({ exit: 0 });
    expect(await push(p, ["origin", HTTPS])).toEqual([]);
  });

  it("never stops the push when the publisher cannot start", async () => {
    const { p, headSha } = await reviewed();
    const res = await runCli(["check-push", "--stdin", "origin", HTTPS, "--json"], { ...p.ctx, stdinText: `refs/heads/feature ${headSha} refs/heads/feature ${"0".repeat(40)}\n`, startAfterPush: () => { throw new Error("EAGAIN"); } });
    expect(res).toMatchObject({ exitCode: 0, output: { ok: true, data: { reason: "head_reviewed" } } });
  });
});

describe("the publication after the push", () => {
  /** Runs it on a fake clock. `seen` is what the remote branch shows at each look; the last value stays. */
  async function publish(p: Project, headSha: string, seen: readonly (string | null)[], { onPause, forge }: { onPause?: () => void; forge?: ForgePort } = {}) {
    vi.useFakeTimers({ toFake: ["Date"] });
    let looks = 0;
    await publishAfterPush({ ...p.ctx, ...(forge ? { forge } : {}), cliVersion: (await import("../../src/apps/cli/index.js")).CLI_VERSION }, { repoRoot: p.root, ref: "refs/heads/feature", headSha, origin: "github.com/acme/app" }, {
      pause: async (ms) => { vi.setSystemTime(Date.now() + ms); onPause?.(); },
      readRef: () => seen[Math.min(looks++, seen.length - 1)]!,
    });
    return looks;
  }

  it("writes one success once the remote branch is at the commit", async () => {
    const { p, headSha } = await reviewed();
    expect(await publish(p, headSha, [null, "0".repeat(40), headSha])).toBe(3);
    expect(p.statuses).toEqual(["success"]);
  });

  it("writes nothing when the push never arrives, and gives up in time", async () => {
    const { p, headSha } = await reviewed();
    expect(await publish(p, headSha, ["0".repeat(40)])).toBe(19);
    expect(p.statuses).toEqual([]);
  });

  it.each<[string, (p: Project) => void]>([
    ["origin points to another repository", (p) => { p.git("remote", "set-url", "origin", FORK); }],
    ["the checkout moved to another commit", (p) => { p.commit({ "src/a.ts": `later ${Date.now()}\n` }); }],
    ["the computer slept past the limit", () => { vi.setSystemTime(Date.now() + 3_600_000); }],
    ["OwlGate was paused", (p) => { p.store((s) => s.setSetting("paused", "1")); }],
  ])("writes nothing when %s", async (_name, change) => {
    const { p, headSha } = await reviewed();
    await publish(p, headSha, [headSha], { onPause: () => change(p) });
    expect(p.statuses).toEqual([]);
  });

  it("does not publish another reviewed commit that was checked out meanwhile", async () => {
    const { p, headSha } = await reviewed();
    p.git("switch", "-qc", "other");
    p.commit({ "src/a.ts": "other\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, result: "PASS" });
    p.statuses.length = 0;
    await publish(p, headSha, [headSha]);
    expect(p.statuses).toEqual([]);
  });

  it("writes nothing when the checks before the request used up the time", async () => {
    const { p, headSha } = await reviewed(), sent: string[] = [];
    const forge: ForgePort = { get kind() { vi.setSystemTime(Date.now() + 45_000); return "github" as const; }, setCommitStatus: async ({ sha }) => { sent.push(sha); return { ok: true }; }, getPullRequest: async () => null };
    await publish(p, headSha, [headSha], { forge });
    expect(sent).toEqual([]);
  });

  it.each<[string, () => Promise<Response>]>([
    ["the reply was lost", async () => { throw new TypeError("fetch failed"); }],
    ["the server failed", async () => new Response("", { status: 502 })],
    ["the commit is unknown", async () => new Response("No commit found for SHA", { status: 422 })],
    ["the limit asks for a long wait", async () => new Response("", { status: 429, headers: { "retry-after": "60" } })],
  ])("asks the forge only once when %s", async (_name, reply) => {
    const { p, headSha } = await reviewed(), fetchFn = vi.fn(reply);
    await publish(p, headSha, [headSha], { forge: new GitHubForgePort({ repo: "acme/app", token: "t", fetchFn: fetchFn as never }) });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe("a PASS that --sync-only cannot publish", () => {
  it("names the plain review, which publishes it without a new reviewer", async () => {
    const { p } = await reviewed();
    const sync = await runCli(["review", "--sync-only", "--json"], { ...p.ctx, cliVersion: "9.9.9" });
    expect(sync.output.error).toMatchObject({ code: "SYNC_UNAVAILABLE", next_command: "owlgate review", details: { reason: "policy_or_evidence_changed" } });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });

    p.main({ "docs/x.md": "x\n" });
    p.git("merge", "-q", "--no-edit", "refs/remotes/origin/main");
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 0, data: { carriedForward: true } });
    expect(await push(p, ["origin", HTTPS])).toEqual([]);
    const carried = await p.run(["review", "--sync-only"]);
    expect(carried).toMatchObject({ exit: 2, statuses: [], error: { next_command: "owlgate review", details: { reason: "unverified_round" } } });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });
  });
});
