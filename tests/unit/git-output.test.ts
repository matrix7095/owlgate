import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  isObjectId, isObjectIdPrefix, parseGitConfigSection, parseNamesZ, parseNumstatZ, parsePushUpdates, parseRawDiffZ, parseRefs, parseStatusZ, parseTreeZ, REFS_FORMAT,
} from "../../src/kernel/git-output.js";

// Windows does not allow these characters in a file name.
const ODD = process.platform === "win32" ? ["说明 文.txt", "it's.txt"] : ["说明 文.txt", "tab\there.txt", "line\nbreak.txt", 'quote".txt', "back\\slash.txt"];

describe("readers of Git output", () => {
  let root = "";
  const git = (...args: string[]): string => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
  const write = (path: string, text: string | Buffer): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "owlgate-git-output-"));
    git("init", "-q", "-b", "main");
    for (const name of ODD) write(`d/${name}`, "a\nb\nc\nd\ne\nf\n");
    write("bin.dat", Buffer.from([0, 1, 2]));
    git("add", "-A"); git("commit", "-qm", "one");
    renameSync(join(root, "d", ODD[0]!), join(root, "d", "moved.txt"));
    for (const name of ODD.slice(1)) write(`d/${name}`, "a\nb\n");
    write("bin.dat", Buffer.from([0, 9]));
    git("add", "-A");
    write("new file.txt", "x\n");
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("keeps the source of a rename on its single destination row", () => {
    const stats = parseNumstatZ(git("diff", "--cached", "-M", "--numstat", "-z"));
    expect(stats.find((s) => s.path === "d/moved.txt")?.sourcePath).toBe(`d/${ODD[0]}`);
    expect(new Map(stats.map((s) => [s.path, [s.added, s.deleted]]))).toEqual(new Map<string, number[]>([
      ["bin.dat", [0, 0]], ["d/moved.txt", [0, 0]], ...ODD.slice(1).map((n): [string, number[]] => [`d/${n}`, [0, 4]]),
    ]));
    const status = parseStatusZ(git("status", "--porcelain=v1", "-z", "--untracked-files=all"));
    expect(status.filter((s) => s.code === "??").map((s) => s.path)).toEqual(["new file.txt"]);
    expect(status.find((s) => s.code.startsWith("R"))).toMatchObject({ path: "d/moved.txt", sourcePath: `d/${ODD[0]}` });
    expect(status.map((s) => s.path)).not.toContain(`d/${ODD[0]}`);
    expect(parseNamesZ(git("ls-files", "-z", "--others", "--exclude-standard"))).toEqual(["new file.txt"]);
  });

  it("reads raw rows and binary files from one command", () => {
    const { rows, binaryPaths } = parseRawDiffZ(git("diff", "--cached", "--no-renames", "--raw", "--numstat", "-z"));
    expect(rows.map((r) => [r.status, r.path]).sort()).toEqual([["A", "d/moved.txt"], ["D", `d/${ODD[0]}`], ["M", "bin.dat"], ...ODD.slice(1).map((n) => ["M", `d/${n}`])].sort());
    expect([...binaryPaths]).toEqual(["bin.dat"]);
    expect(parseRawDiffZ("")).toEqual({ rows: [], binaryPaths: new Set() });
  });

  it("reads trees, refs and a detached symbolic ref", () => {
    const rows = parseTreeZ(git("ls-tree", "-r", "-l", "-z", "HEAD"));
    expect(rows.map((r) => r.path).sort()).toEqual(["bin.dat", ...ODD.map((n) => `d/${n}`)].sort());
    expect(rows.find((r) => r.path === "bin.dat")).toMatchObject({ mode: "100644", kind: "blob", size: 3 });
    expect(parseTreeZ(git("ls-tree", "-z", "HEAD")).find((r) => r.path === "d")).toMatchObject({ kind: "tree", size: null });
    const sha = "a".repeat(40);
    expect(parseTreeZ(`100644 blob ${sha}     BAD\ta.md\0`)).toEqual([{ mode: "100644", kind: "blob", sha, size: null, path: "a.md" }]); // Git cannot find the blob.
    const head = git("rev-parse", "HEAD").trim();
    git("update-ref", "refs/remotes/origin/main", head); git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    const refs = parseRefs(git("for-each-ref", REFS_FORMAT));
    expect(refs.get("refs/remotes/origin/HEAD")).toEqual({ target: "refs/remotes/origin/main", sha: head });
    expect(refs.get("refs/heads/main")).toEqual({ target: "", sha: head });
    expect(parseRefs("").size).toBe(0);
  });

  it("reads the updates of a push and skips broken lines", () => {
    const [a, b] = ["a".repeat(40), "0".repeat(40)];
    expect(parsePushUpdates(`refs/heads/x ${a} refs/heads/y ${b}\r\nbroken line\n`)).toEqual([{ localRef: "refs/heads/x", localSha: a, remoteRef: "refs/heads/y", remoteSha: b }]);
  });

  it("tells object IDs from abbreviations", () => {
    expect([isObjectId("a".repeat(40)), isObjectId("A".repeat(64)), isObjectId("a".repeat(41)), isObjectId(null)]).toEqual([true, true, false, false]);
    expect([isObjectIdPrefix("abcdef1"), isObjectIdPrefix("abcdef"), isObjectIdPrefix("HEAD")]).toEqual([true, false, false]);
  });

  it("leaves a config file to Git when it holds more than plain values", () => {
    const text = '[core]\n\tbare = false # note\n[remote "origin"]\n\turl = "/a b" ; x\n';
    expect(parseGitConfigSection(text, "core", null)?.get("bare")).toBe("false");
    expect(parseGitConfigSection(text, "remote", "origin")?.get("url")).toBe("/a b");
    for (const extra of ["[include]\n\tpath = x\n", "[remote.origin]\n\turl = y\n", '[core]\n\tx = a\\"b\n']) expect(parseGitConfigSection(text + extra, "core", null)).toBeNull();
  });
});
