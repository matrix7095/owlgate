import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { findLefthookConfig, installPrePushHook, mergeLefthookPrePush } from "../../src/adapters/git/worktree.js";

const OWLGATE = { run: "owlgate check-push --stdin" };

describe("mergeLefthookPrePush", () => {
  it("adds a pre-push section when none exists and keeps other hooks", () => {
    const out = mergeLefthookPrePush("pre-commit:\n  commands:\n    fmt:\n      run: pnpm fmt\n");
    expect(out).not.toBeNull();
    expect(parse(out ?? "")).toEqual({
      "pre-commit": { commands: { fmt: { run: "pnpm fmt" } } },
      "pre-push": { commands: { owlgate: OWLGATE } },
    });
  });

  it("merges into an existing pre-push section instead of adding a duplicate key", () => {
    const raw = "# team hooks\npre-push:\n  parallel: true\n  commands:\n    lint: # must keep running\n      run: pnpm lint\n";
    const out = mergeLefthookPrePush(raw) ?? "";
    expect(out.match(/^pre-push:/gm)).toHaveLength(1);
    expect(parse(out)).toEqual({ "pre-push": { parallel: true, commands: { lint: { run: "pnpm lint" }, owlgate: OWLGATE } } });
    expect(out).toContain("# team hooks");
    expect(out).toContain("# must keep running");
  });

  it("fills an empty pre-push key and an empty file", () => {
    expect(parse(mergeLefthookPrePush("pre-push:\n") ?? "")).toEqual({ "pre-push": { commands: { owlgate: OWLGATE } } });
    expect(parse(mergeLefthookPrePush("") ?? "")).toEqual({ "pre-push": { commands: { owlgate: OWLGATE } } });
  });

  it("is a no-op when owlgate already runs under any command or job name", () => {
    expect(mergeLefthookPrePush("pre-push:\n  commands:\n    gate:\n      run: owlgate check-push --stdin\n")).toBeNull();
    expect(mergeLefthookPrePush("pre-push:\n  jobs:\n    - run: owlgate   check-push --stdin\n")).toBeNull();
  });

  it("does not treat a comment mentioning owlgate as installed", () => {
    const out = mergeLefthookPrePush("# TODO: owlgate check-push\npre-push:\n  commands:\n    lint:\n      run: pnpm lint\n");
    expect(out).not.toBeNull();
    expect(parse(out ?? "")["pre-push"].commands.owlgate).toEqual(OWLGATE);
  });

  it("picks a free key when an unrelated command is already named owlgate", () => {
    const out = mergeLefthookPrePush("pre-push:\n  commands:\n    owlgate:\n      run: echo custom\n");
    expect(parse(out ?? "")["pre-push"].commands).toEqual({ owlgate: { run: "echo custom" }, "owlgate-2": OWLGATE });
  });

  it("refuses to rewrite configs it cannot merge safely", () => {
    expect(() => mergeLefthookPrePush("pre-push: [oops")).toThrow("Cannot parse lefthook config");
    expect(() => mergeLefthookPrePush("- a\n- b\n")).toThrow("top level is not a mapping");
    expect(() => mergeLefthookPrePush("pre-push: run-everything\n")).toThrow("pre-push is not a mapping");
    expect(() => mergeLefthookPrePush("pre-push:\n  commands: [a]\n")).toThrow("pre-push.commands is not a mapping");
  });
});

describe("installPrePushHook with lefthook", () => {
  let repo: string;
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "owlgate-lefthook-"));
    execFileSync("git", ["init", "-q", repo]);
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  it.each(["lefthook.yml", "lefthook.yaml", ".lefthook.yml", ".lefthook.yaml"])("detects %s", (name) => {
    writeFileSync(join(repo, name), "pre-push:\n  commands:\n    lint:\n      run: pnpm lint\n");
    expect(findLefthookConfig(repo)).toBe(join(repo, name));
    const res = installPrePushHook(repo);
    expect(res).toEqual({ mode: "lefthook", path: join(repo, name) });
    expect(parse(readFileSync(res.path, "utf8"))["pre-push"].commands).toEqual({ lint: { run: "pnpm lint" }, owlgate: OWLGATE });
  });

  it("is idempotent", () => {
    const path = join(repo, "lefthook.yml");
    writeFileSync(path, "pre-push:\n  commands:\n    lint:\n      run: pnpm lint\n");
    installPrePushHook(repo);
    const once = readFileSync(path, "utf8");
    installPrePushHook(repo);
    expect(readFileSync(path, "utf8")).toBe(once);
  });
});
