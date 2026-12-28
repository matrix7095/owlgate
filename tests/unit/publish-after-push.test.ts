import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubForgePort } from "../../src/adapters/forge/status-port.js";
import { runCli } from "../../src/apps/cli/index.js";
import type { ForgePort } from "../../src/ports/forge.js";
import { publishAfterPush, type PushedReview } from "../../src/usecases/push/after-push.js";
import { CLI_ARGS } from "../helpers/bundles.js";
import { planProject } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { vi.useRealTimers(); while (cleanup.length) cleanup.pop()!(); });
const HTTPS = "https://github.com/acme/app.git", SSH = "git@github.com:acme/app.git", FORK = "https://github.com/someone/app.git";
const ORIGIN = createHash("sha256").update(HTTPS).digest("hex");
const CLAUDE = { agent: "claude", model: "claude-opus-5-5", family: "claude" };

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
      expect(await push(p, ["origin", url])).toEqual([{ repoRoot: p.root, ref: "refs/heads/feature", headSha, origin: ORIGIN }]);
    }
  });

  it("is none for another repository, an unknown target, a tag or a worker", async () => {
    const { p } = await reviewed();
    expect(await push(p, ["origin", FORK])).toEqual([]); // remote.origin.pushurl
    expect(await push(p, ["fork", HTTPS])).toEqual([]);
    expect(await push(p, ["origin"])).toEqual([]);
    expect(await push(p, [])).toEqual([]); // Lefthook
    expect(await push(p, ["origin", HTTPS], { stdinText: "" })).toEqual([]);
    expect(await push(p, ["origin", HTTPS], { ref: "refs/tags/v1" })).toEqual([]);
    expect(await push(p, ["origin", HTTPS], { env: { OWLGATE_ACTIVE: "1" } })).toEqual([]);
  });

  it("is none for an unreviewed or a skipped commit", async () => {
    const { p } = await reviewed();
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
  async function publish(p: Project, headSha: string, seen: readonly (string | null)[], { onPause, onRead, forge }: { onPause?: () => void; onRead?: (timeoutMs: number) => void; forge?: ForgePort } = {}) {
    vi.useFakeTimers({ toFake: ["Date"] });
    let looks = 0;
    await publishAfterPush({ ...p.ctx, ...(forge ? { forge } : {}), cliVersion: (await import("../../src/apps/cli/index.js")).CLI_VERSION }, { repoRoot: p.root, ref: "refs/heads/feature", headSha, origin: ORIGIN }, {
      pause: async (ms) => { vi.setSystemTime(Date.now() + ms); onPause?.(); },
      readRef: (_root, _ref, timeoutMs) => { onRead?.(timeoutMs); return seen[Math.min(looks++, seen.length - 1)]!; },
    });
    return looks;
  }

  it("writes one success once the remote branch is at the commit", async () => {
    const { p, headSha } = await reviewed();
    expect(await publish(p, headSha, [null, "0".repeat(40), headSha])).toBe(3);
    expect(p.statuses).toEqual(["success"]);
  });

  it("replays the rejected status after push, including the marker when reviewer selection allows any family", async () => {
    const p = planProject(cleanup, { model: CLAUDE, policy: "cross_family: { reviewer: any }\n" });
    p.git("remote", "add", "origin", HTTPS);
    const headSha = p.commit({ "src/a.ts": "changed\n" });
    p.state.pushed = false;
    p.state.review = { summary: "Cache verified. " + "中文".repeat(100) };
    const first = await p.run(["review"]);
    expect(first).toMatchObject({ exit: 0, result: "PASS", data: { crossFamily: false, forgeStatus: { written: false } } });
    const status = p.writes.at(-1)!;
    expect(status).toMatchObject({ sha: headSha, context: "owlgate/review", state: "success" });
    expect(status.description).toHaveLength(140);
    expect(status.description.startsWith("Cache verified. ")).toBe(true);
    expect(status.description.endsWith(`... [same-family] (${first.caseId})`)).toBe(true);

    expect(await push(p, ["origin", HTTPS])).toHaveLength(1);
    p.state.pushed = true;
    const before = p.writes.length;
    await publish(p, headSha, [null, headSha]);
    expect(p.writes.slice(before)).toEqual([status]);
    expect(p.starts).toHaveLength(1);
  });

  it.each([true, false])("preserves the public PASS on reuse and repeated sync, including older rounds (fallback %s)", async (fallback) => {
    const path = fallback ? "src/a;b.ts" : "src/a); No cross-family model available; fell back to same-family example.ts";
    const policy = `rules:\n  - when: { paths: ${JSON.stringify(["auth/**", path])} }\n    then: { action: review }\n`;
    const p = planProject(cleanup, { policy, ...(fallback ? { model: CLAUDE } : {}) });
    const file = "auth/No cross-family model available; fell back to same-family example.ts";
    p.commit({ [file]: "changed\n" });
    p.state.review = {
      summary: "Lookup verified.",
      findings: [{ id: "F1", severity: "minor", file, line: 1, claim: "Internal note", evidence: "PRIVATE_EVIDENCE", repro: null, prior_id: null }],
    };
    const first = await p.run(["review"]);
    expect(first).toMatchObject({ exit: 0, result: "PASS", data: { crossFamily: !fallback, forgeStatus: { written: true } } });
    const status = p.writes.at(-1)!;
    expect(status.description).toBe(`[Risk: L2-PATH-AUTH] Lookup verified.${fallback ? " [same-family]" : ""} (${first.caseId})`);
    const repeat = async (args: string[]) => {
      expect(await p.run(args)).toMatchObject({ exit: 0, dispatched: 0, caseId: first.caseId, round: 1, statuses: ["success"] });
      expect(p.writes.at(-1)).toEqual(status);
    };
    await repeat(["review", "--sync-only"]);
    await repeat(["review"]);
    await repeat(["review", "--sync-only"]);

    p.store((s) => {
      const round = s.getRound(first.caseId, 1)!, result = JSON.parse(round.result!);
      expect(round.reason).toContain(path);
      expect(round.reason).toContain(file);
      delete result.status_same_family;
      s.upsertRound({ ...round, result: JSON.stringify(result) });
    });
    await repeat(["review", "--sync-only"]);
    await repeat(["review"]);
  });

  it("never guesses a family or substitutes private details for a missing summary", async () => {
    const p = planProject(cleanup, { model: CLAUDE });
    p.commit({ "src/a.ts": "changed\n" });
    const first = await p.run(["review", "--from", "unknown"]);
    expect(first.data["crossFamily"]).toBeNull();
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 0, statuses: ["success"] });
    expect(p.writes.at(-1)?.description).toBe(`OK (${first.caseId})`);
    p.store((s) => {
      const round = s.getRound(first.caseId, 1)!, result = JSON.parse(round.result!);
      delete result.summary;
      delete result.status_same_family;
      s.upsertRound({ ...round, reason: "Private model selection", result: JSON.stringify({ ...result, rationale: "Private rationale" }) });
    });
    expect(await p.run(["review", "--sync-only"])).toMatchObject({ exit: 2, statuses: [], error: { details: { reason: "unverified_round" } } });
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });
    expect(p.writes.at(-1)?.description).toBe(`Review passed (status synced) (${first.caseId})`);
  });

  it("writes nothing when the push never arrives, and gives up in time", async () => {
    const { p, headSha } = await reviewed();
    expect(await publish(p, headSha, ["0".repeat(40)])).toBe(19);
    expect(p.statuses).toEqual([]);
  });

  it.each<[string, (p: Project) => void]>([
    ["origin points to another repository", (p) => { p.git("remote", "set-url", "origin", FORK); }],
    ["origin uses another protocol now", (p) => { p.git("remote", "set-url", "origin", SSH); }],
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

  it("gives each look at the remote only the time that is left, and starts nothing after a late answer", async () => {
    const { p, headSha } = await reviewed(), limits: number[] = [], kind = vi.fn(() => "github" as const);
    const forge: ForgePort = { get kind() { return kind(); }, setCommitStatus: async () => ({ ok: true }), getPullRequest: async () => null };
    await publish(p, headSha, [null, headSha], { forge, onRead: (ms) => { limits.push(ms); vi.setSystemTime(Date.now() + 25_000); } });
    expect(limits).toEqual([38_000, 11_000]);
    expect(kind).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform === "win32")("runs in the background and asks nobody for a password", async () => {
    const { p, headSha } = await reviewed(), asked = join(p.box, "asked"), helper = join(p.box, "askpass.sh");
    writeFileSync(helper, `#!/bin/sh\ntouch "${asked}"\necho x\n`, { mode: 0o755 });
    let requests = 0;
    const server = createServer((_req, res) => { requests += 1; res.writeHead(401, { "www-authenticate": 'Basic realm="x"' }).end(); });
    await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/acme/app.git`;
    cleanup.push(() => { server.close(); });
    p.git("remote", "set-url", "origin", url);
    const env = { ...process.env, ...p.ctx.env, OWLGATE_V1_DB_PATH: p.ctx.v1DbPath, OWLGATE_STATE_DIR: p.box, OWLGATE_ACTIVE: "", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ASKPASS: helper, SSH_ASKPASS: helper };
    const hook = spawn(process.execPath, [...CLI_ARGS, "check-push", "--stdin", "origin", url], { cwd: p.root, env, stdio: ["pipe", "ignore", "ignore"] });
    hook.stdin.end(`refs/heads/feature ${headSha} refs/heads/feature ${"0".repeat(40)}\n`);
    expect(await new Promise((done) => { hook.once("close", done); })).toBe(0);
    // The second look shows that the first one ended without an answer.
    await vi.waitFor(() => { expect(requests).toBeGreaterThanOrEqual(2); }, { timeout: 25_000, interval: 100 });
    p.git("remote", "remove", "origin"); // Ends the background process.
    expect(existsSync(asked)).toBe(false);
  }, 40_000);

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
    const again = await p.run(["review"]);
    expect(again).toMatchObject({ exit: 0, dispatched: 0, statuses: ["success"] });
    expect(p.writes.at(-1)?.description).toBe(`Review passed (status synced) (${again.caseId})`);
  });
});
