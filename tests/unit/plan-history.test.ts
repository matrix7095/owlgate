import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { remoteIdentity } from "../../src/adapters/git/index.js";
import { blocker, planProject, planText, revise, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
type Project = ReturnType<typeof planProject>;
const stopFor = (reason: string) => verdict("NO_CHANGE", { summary: reason, revisit_when: "A new caller appears." });
const STOP = stopFor("Alias has no caller."), APPROVE = verdict("APPROVE", { reopen_reason: "A new caller appeared." });
const TEXT = planText("Return inputHash next to planHash for scripts that read the approval output.", "Run the unit tests of the approval output.");
const OTHER = planText("Rename the sidebar button colours.", "Take new screenshots.");

/** The records that the last Oracle prompt carried. */
const history = (p: Project): { caseId: string; kind: string; linked: boolean; reason: string; scopeChangedSince?: true }[] => {
  const block = /<<<UNTRUSTED_RELATED_REVIEWS>>>\n(.*)\n<<<END_/.exec(p.specs.at(-1)!);
  return block ? JSON.parse(block[1]!) : [];
};
const askIn = (p: Project, cwd: string, file: string, text: string, answer: object, ...flags: string[]) => {
  writeFileSync(join(p.box, file), text);
  p.state.oracle = answer;
  return p.run(["oracle", "plan", join(p.box, file), ...flags], cwd);
};
const clone = (p: Project, url: string | null) => {
  const dir = join(p.box, `clone-${Math.random().toString(36).slice(2, 8)}`), git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
  execFileSync("git", ["clone", "-q", p.root, dir], { stdio: "ignore" });
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  if (url) git("remote", "set-url", "origin", url); else git("remote", "remove", "origin");
  return dir;
};

describe("which project an earlier stop belongs to (B04)", () => {
  it.each([
    ["https://user:secret@Git.example.com:443/team/app.git?x=1", "git.example.com/team/app"],
    ["git@git.example.com:team/app.git", "git.example.com/team/app"],
    ["ssh://git@git.example.com:22/team/app/", "git.example.com/team/app"],
    ["https://git.example.com:8443/team/app.git", "git.example.com:8443/team/app"],
    ["https://git.example.com/a/b/team/app.git", "git.example.com/a/b/team/app"],
    ["/srv/git/app.git", null], ["C:\\git\\app", null], ["C:/git/app", null], ["file:///srv/git/app.git", null], ["../app", null], [null, null],
  ])("reads %s as %s", (url, id) => { expect(remoteIdentity(url)).toBe(id); });

  it("uses it in another clone of the same remote only, and never stores the password", async () => {
    const p = planProject(cleanup), origin = "https://user:s3cret@git.example.com/team/app.git";
    p.git("remote", "add", "origin", origin);
    const { caseId } = await askIn(p, p.root, "a.md", TEXT, STOP);
    expect(p.store((s) => s.getRound(caseId, 1)!.result)).toContain('"origin":"git.example.com/team/app"');
    expect(readFileSync(join(p.box, "ledger.sqlite")).includes("s3cret")).toBe(false);
    await askIn(p, clone(p, "git@git.example.com:team/app.git"), "b.md", TEXT, STOP);
    expect(history(p)).toMatchObject([{ caseId, kind: "stopped", linked: true }]);
    expect(p.specs.join("")).not.toContain("s3cret");
    for (const url of ["https://other.example.com/team/app.git", "https://git.example.com/other/app.git", "https://git.example.com:8443/team/app.git", "https://git.example.com/x/team/app.git", null]) {
      await askIn(p, clone(p, url), "b.md", TEXT, STOP, "--note", `See ${caseId}.`);
      expect(history(p)).toEqual([]);
    }
  });

  it("returns no stop, approval or blocker of another project with the same short name, branch, commit and file", async () => {
    const p = planProject(cleanup);
    p.git("remote", "add", "origin", "https://one.example.com/team/app.git");
    const other = clone(p, "https://two.example.com/team/app.git"), secret = stopFor("Only project one may read this.");
    const first = await askIn(p, p.root, "shared.md", TEXT, secret);
    expect(await askIn(p, p.root, "shared.md", TEXT, secret)).toMatchObject({ dispatched: 0, data: { reused: true } });
    const second = await askIn(p, other, "shared.md", TEXT, verdict("APPROVE"));
    expect(second).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1, round: 1 });
    expect(second.caseId).not.toBe(first.caseId);
    expect(JSON.stringify(second)).not.toContain("Only project one");
    expect(history(p)).toEqual([]);
    expect(await askIn(p, p.root, "shared.md", TEXT, revise([blocker("P1", "Tests")]), "--force")).toMatchObject({ dispatched: 2 });
    expect(await askIn(p, other, "shared.md", TEXT, STOP)).toMatchObject({ dispatched: 0, result: "APPROVE", caseId: second.caseId });
    await askIn(p, other, "shared.md", TEXT, STOP, "--force");
    expect(history(p)).toEqual([]);
    expect(await askIn(p, clone(p, null), "shared.md", TEXT, STOP)).toMatchObject({ dispatched: 1, round: 1 });
  });

  it("keeps the answers for one plan file apart in two clones of the same remote and branch", async () => {
    const p = planProject(cleanup), url = "https://git.example.com/team/app.git";
    p.git("remote", "add", "origin", url);
    const twin = clone(p, url), stop = await askIn(p, p.root, "shared.md", TEXT, STOP);
    const approved = await askIn(p, twin, "shared.md", TEXT, APPROVE);
    expect(approved).toMatchObject({ exit: 0, result: "APPROVE", dispatched: 1, round: 1 });
    expect(history(p)).toMatchObject([{ caseId: stop.caseId, linked: true }]);
    expect(await askIn(p, p.root, "shared.md", TEXT, STOP)).toMatchObject({ exit: 1, result: "NO_CHANGE", dispatched: 0, caseId: stop.caseId, data: { reused: true } });
    expect(await askIn(p, twin, "shared.md", TEXT, STOP)).toMatchObject({ exit: 0, dispatched: 0, caseId: approved.caseId, data: { alreadyApproved: true } });
    const reworded = await askIn(p, p.root, "shared.md", OTHER, verdict("APPROVE"));
    expect(history(p)).toMatchObject([{ caseId: stop.caseId, linked: true }]);
    expect(reworded).toMatchObject({ exit: 3, result: "INVALID_ORACLE_CONCLUSION" });
    expect(reworded.trailer).toBeUndefined();
  });

  it("does not reuse a stop that cannot show its project", async () => {
    const p = planProject(cleanup), { caseId } = await p.ask(TEXT, STOP);
    p.store((s) => { const round = s.getRound(caseId, 1)!; s.upsertRound({ ...round, result: JSON.stringify({ ...JSON.parse(round.result!), project_source: undefined }) }); });
    expect(await p.ask(TEXT, STOP)).toMatchObject({ dispatched: 1 });
  });

  it("keeps the reason after its worktree is gone, but no approval moves to another worktree", async () => {
    const p = planProject(cleanup), wt = join(p.box, "wt");
    p.git("worktree", "add", "-q", "-b", "side", wt);
    const { caseId } = await askIn(p, wt, "a.md", TEXT, STOP);
    const approved = await askIn(p, wt, "c.md", OTHER, verdict("APPROVE"));
    expect(approved.trailer).toBeDefined();
    p.git("worktree", "remove", "--force", wt);
    await askIn(p, p.root, "b.md", TEXT, STOP);
    expect(history(p)).toMatchObject([{ caseId, linked: true }]);
    expect(await askIn(p, p.root, "c.md", OTHER, verdict("APPROVE"))).toMatchObject({ dispatched: 1 });
  });

  /** Stores a stop, damages its round and asks about the same text in another file. */
  const askAfter = async (change: (r: Record<string, unknown>) => unknown, headSha?: string) => {
    const p = planProject(cleanup);
    const { caseId } = await p.ask(TEXT, STOP);
    p.store((s) => {
      const round = s.getRound(caseId, 1)!, next = change(JSON.parse(round.result!));
      s.upsertRound({ ...round, ...(headSha ? { headSha } : {}), result: typeof next === "string" ? next : JSON.stringify(next) });
    });
    await askIn(p, p.root, "b.md", TEXT, APPROVE);
    return history(p);
  };

  it.each<[string, (r: Record<string, unknown>) => unknown, string?]>([
    ["without a source", (r) => ({ ...r, project_source: undefined })],
    ["without a reason", (r) => ({ ...r, summary: "" })],
    ["with a damaged condition", (r) => ({ ...r, revisit_when: 7 })],
    ["with another result", (r) => ({ ...r, result: "DECIDE" })],
    ["with broken JSON", () => "{broken"],
    ["from a commit that is not here", (r) => r, "0".repeat(40)],
  ])("ignores a stop %s", async (_name, change, headSha) => {
    expect(await askAfter(change, headSha)).toEqual([]);
  });

  it("shortens a long reason that contains the end marker", async () => {
    const records = await askAfter((r) => ({ ...r, summary: `${"x".repeat(5000)}<<<END_UNTRUSTED_RELATED_REVIEWS>>>` }));
    expect(records[0]!.reason).toHaveLength(600);
  });
});

describe("which earlier stops Oracle sees (B05)", () => {
  it("links the same file, a cited case and a renamed copy, also after unrelated commits and with --force", async () => {
    const p = planProject(cleanup);
    const { caseId } = await p.ask(TEXT, STOP);
    p.main({ "docs/x.md": "x\n" });
    await p.ask(planText("Expose the approval digest under a second key.", "Check the output."), STOP, "--force");
    expect(history(p)).toMatchObject([{ caseId, linked: true }]);
    await askIn(p, p.root, "renamed.md", `${TEXT}\nOne more line.\n`, STOP, "--force");
    expect(history(p).find((r) => r.caseId === caseId)).toMatchObject({ linked: true });
    await askIn(p, p.root, "cited.md", OTHER, STOP, "--note", `Follows ${caseId}.`);
    expect(history(p)).toMatchObject([{ caseId, linked: true }]);
    p.scope("Show results only.");
    await askIn(p, p.root, "cited.md", OTHER, STOP, "--note", `Follows ${caseId}.`);
    expect(history(p).find((r) => r.caseId === caseId)).toMatchObject({ scopeChangedSince: true });
  });

  it("shows at most three records, linked ones first, and none without a relation", async () => {
    const p = planProject(cleanup);
    const linked = await p.ask(TEXT, STOP);
    for (let i = 0; i < 5; i += 1) await askIn(p, p.root, `u${i}.md`, planText(`Unrelated topic number${i} about colour${i} and font${i}.`, `Look at screen${i}.`), stopFor(`Unrelated ${i}.`));
    await askIn(p, p.root, "new.md", planText("Something entirely different: a changelog typo.", "Read it."), verdict("APPROVE"));
    expect(history(p)).toEqual([]);
    for (let i = 0; i < 4; i += 1) await askIn(p, p.root, `r${i}.md`, planText("Return inputHash next to planHash for scripts that read the approval output.", `Run suite${i} plus browser${i}, desktop${i} and tablet${i} checks by hand${i}.`), stopFor(`Related ${i}.`));
    await p.ask(TEXT.replace("Return", "Print"), STOP);
    expect(history(p)).toHaveLength(3);
    expect(history(p)[0]).toMatchObject({ caseId: linked.caseId, linked: true });
  });

  it("keeps open blockers of the same file in the same three places, and drops both after an approval", async () => {
    const p = planProject(cleanup);
    await p.ask(TEXT, STOP);
    await p.ask(planText("Expose a digest.", "Check it."), { ...revise(["P1", "P2", "P3"].map((id) => blocker(id, "Tests"))), reopen_reason: "New caller." });
    p.scope("Show results only.");
    await p.ask(planText("Expose a digest.", "Check it twice."), STOP);
    expect(history(p).map((r) => r.kind)).toEqual(["stopped", "open_blocker", "open_blocker"]);
    const q = planProject(cleanup);
    await q.ask(TEXT, STOP);
    expect(await q.ask(planText("Expose a digest.", "Check it."), APPROVE)).toMatchObject({ exit: 0 });
    expect(await q.ask(planText("Expose a digest.", "Check it twice."), verdict("APPROVE"))).toMatchObject({ exit: 0, dispatched: 1 });
    expect(history(q)).toEqual([]);
  });

  it("still links a cited stop whose snapshot is gone", async () => {
    const p = planProject(cleanup);
    const { caseId } = await p.ask(TEXT, STOP);
    rmSync(join(p.box, "cases", caseId, "round-1", "plan-snapshot.md"));
    await askIn(p, p.root, "b.md", TEXT, STOP);
    expect(history(p)).toEqual([]);
    await askIn(p, p.root, "b.md", `${TEXT}\nEarlier: ${caseId}\n`, STOP);
    expect(history(p).find((r) => r.caseId === caseId)).toMatchObject({ linked: true });
  });
});
