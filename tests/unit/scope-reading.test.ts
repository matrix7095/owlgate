import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readProjectScope, scopeProblem } from "../../src/usecases/evidence/project-scope.js";
import { planProject, scopeDoc, verdict } from "../helpers/plan-project.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const project = (files: Record<string, string>) => planProject(cleanup, { files });
const LINK = scopeDoc("[Scope](docs/scope.md)"), APPROVED = "OwlGate-Scope-Approved: go ahead";
const utf16Units = (n: number) => "\u{1F989}".repeat(Math.floor(n / 2)) + "x".repeat(n % 2);

describe("reading the scope of the default branch (A06)", () => {
  it("accepts 2048 UTF-16 units and rejects 2049, inline and linked", () => {
    for (const files of [(text: string) => ({ "AGENTS.md": scopeDoc(text) }), (text: string) => ({ "AGENTS.md": LINK, "docs/scope.md": `${text}\n` })]) {
      expect(readProjectScope(project(files(utf16Units(2048))).root)).toMatchObject({ status: "present", body: utf16Units(2048) });
      expect(readProjectScope(project(files(utf16Units(2049))).root)).toMatchObject({ status: "invalid", reason: expect.stringContaining("2049 characters; the limit is 2048") });
    }
  });

  it.each([
    ["two sections", { "AGENTS.md": `${scopeDoc("A.")}\n## Project Scope\nB.\n` }, '2 "## Project Scope" sections'],
    ["an empty section", { "AGENTS.md": scopeDoc("") }, "is empty"],
    ["a link that leaves the repository", { "AGENTS.md": scopeDoc("[Scope](../scope.md)") }, "not a plain relative .md path"],
    ["a web link", { "AGENTS.md": scopeDoc("[Scope](https://example.invalid/scope.md)") }, "not a plain relative .md path"],
    ["a link to a missing file", { "AGENTS.md": LINK }, "docs/scope.md does not exist"],
    ["a link to another link", { "AGENTS.md": LINK, "docs/scope.md": "[Scope](other.md)\n" }, "only links to another file"],
    ["a file over 128 KiB", { "AGENTS.md": LINK, "docs/scope.md": "x".repeat(128 * 1024 + 1) }, "over 128 KiB"],
  ])("names the problem for %s and warns instead of hiding it", async (_label, files, reason) => {
    const p = project(files);
    expect(scopeProblem(readProjectScope(p.root))).toContain(reason);
    const res = await p.ask("# Plan\nShow results.\n", verdict("APPROVE"));
    expect(res).toMatchObject({ exit: 0, warnings: [expect.stringContaining(reason)] });
    expect(p.specs[0]).not.toContain("UNTRUSTED_PROJECT_SCOPE");
  });

  it("separates an unreadable file from a missing scope and never reuses a verdict on it", async () => {
    const p = project({ "AGENTS.md": scopeDoc("Show results.") });
    const object = p.git("rev-parse", "HEAD:AGENTS.md");
    rmSync(join(p.root, ".git", "objects", object.slice(0, 2), object.slice(2)));
    expect(readProjectScope(p.root)).toMatchObject({ status: "unavailable", key: null, reason: expect.stringContaining("cannot be read") });
    for (let i = 0; i < 2; i += 1) expect(await p.ask("# Plan\nShow results.\n", verdict("APPROVE"))).toMatchObject({ dispatched: 1, warnings: [expect.stringContaining("cannot be read")] });
  });
});

describe("a proposed scope in the reviewed branch (A07)", () => {
  it.each([
    ["too long despite an approval line", { "AGENTS.md": scopeDoc("Show results.") }, { "AGENTS.md": scopeDoc("x".repeat(2049)) }, "2049 characters"],
    ["duplicated despite an approval line", { "AGENTS.md": scopeDoc("Show results.") }, { "AGENTS.md": `${scopeDoc("A.")}\n## Project Scope\nB.\n` }, "2 \"## Project Scope\" sections"],
    ["a linked file that grew too long", { "AGENTS.md": LINK, "docs/scope.md": "Show results.\n" }, { "docs/scope.md": "x".repeat(2049) }, "docs/scope.md has 2049 characters"],
  ])("stops when it is %s, and says why", async (_label, files, change, reason) => {
    const p = project(files);
    p.commit(change as Record<string, string>, APPROVED);
    const res = await p.run(["review"]);
    expect(res).toMatchObject({ exit: 3, result: "SCOPE_OWNER_REQUIRED", dispatched: 0, statuses: [], error: { message: expect.stringContaining(reason) } });
    expect(readProjectScope(p.root)).toMatchObject({ status: "present", body: "Show results." });
  });

  it("stops when another section makes AGENTS.md too large to read, although the scope text is the same", async () => {
    const p = project({ "AGENTS.md": scopeDoc("Show results.") });
    p.commit({ "AGENTS.md": `${scopeDoc("Show results.")}${"x".repeat(128 * 1024)}`, "src/a.ts": "changed\n" }, APPROVED);
    expect(await p.run(["review"])).toMatchObject({ exit: 3, result: "SCOPE_OWNER_REQUIRED", error: { message: expect.stringContaining("over 128 KiB") } });
  });

  it("asks for approval when only the linked file changed, and keeps the old scope in force after it", async () => {
    const p = project({ "AGENTS.md": LINK, "docs/scope.md": "Show results.\n" });
    p.commit({ "docs/scope.md": "Show results and send them.\n", "src/a.ts": "changed\n" });
    expect(await p.run(["review"])).toMatchObject({ exit: 3, result: "SCOPE_OWNER_REQUIRED", dispatched: 0 });
    p.git("commit", "-q", "--amend", "-m", "change", "-m", APPROVED);
    expect(await p.run(["review"])).toMatchObject({ exit: 0, dispatched: 1 });
    expect(p.specs[0]).toContain('"Show results."');
    expect(p.specs[0]!.split("<<<END_UNTRUSTED_PROJECT_SCOPE>>>")[0]).not.toContain("send them");
  });
});
