import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseRepoSlugFromUrl, resolveDefaultGitTimeoutMs, resolveOriginUrl } from "../../src/adapters/git/index.js";

// The origin fast path reads .git/config directly; it must give the same answer as git or defer to it.
const gitUrl = (cwd: string): string | null => {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch { return null; }
};

describe("git config fast path agrees with git remote get-url origin", () => {
  let root: string;
  const saved = new Map<string, string | undefined>();
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "owlgate-git-config-"));
    const home = join(root, "home"), xdg = join(root, "xdg");
    mkdirSync(home); mkdirSync(xdg);
    // Hide the machine's own git config so the fast path is the one under test.
    const scrub = Object.keys(process.env).filter((k) => /^GIT_(?:CONFIG|DIR$|COMMON_DIR$|WORK_TREE$)/.test(k));
    for (const k of [...scrub, "HOME", "USERPROFILE", "XDG_CONFIG_HOME"]) saved.set(k, process.env[k]);
    for (const k of scrub) delete process.env[k];
    process.env["HOME"] = home; process.env["USERPROFILE"] = home; process.env["XDG_CONFIG_HOME"] = xdg;
  });
  afterAll(() => {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(root, { recursive: true, force: true });
  });

  let n = 0;
  const repoWith = (configTail: string): string => {
    const repo = join(root, `repo-${n++}`);
    execFileSync("git", ["init", "-q", repo], { stdio: "ignore" });
    appendFileSync(join(repo, ".git", "config"), configTail, "utf8");
    return repo;
  };

  it.each([
    ["plain section", '[remote "origin"]\n\turl = https://h.example/o/plain.git\n'],
    ["key on the header line", '[remote "origin"] url = https://h.example/o/same-line.git\n'],
    ["legacy dotted header", "[remote.origin]\n\turl = https://h.example/o/legacy.git\n"],
    ["semicolon comment without a space", '[remote "origin"]\n\turl = https://h.example/o/semi.git;note\n'],
    ["hash comment without a space", '[remote "origin"]\n\turl = https://h.example/o/hash#frag.git\n'],
    ["quoted value with a trailing comment", '[remote "origin"]\n\turl = "https://h.example/o/quoted.git" # note\n'],
    ["quoted value with a hash inside", '[remote "origin"]\n\turl = "https://h.example/o/in#side.git"\n'],
    ["upper-case section name", '[Remote "origin"]\n\turl = https://h.example/o/caps.git\n'],
    ["subsection with different case", '[remote "Origin"]\n\turl = https://h.example/o/other.git\n'],
    ["escaped value", '[remote "origin"]\n\turl = "C:\\\\repos\\\\escaped"\n'],
  ])("%s", (_name, configTail) => {
    const repo = repoWith(configTail);
    expect(resolveOriginUrl(repo)).toBe(gitUrl(repo));
  });
});

describe("parseRepoSlugFromUrl", () => {
  it.each([
    ["https://github.com/o/r.git/", "o/r"],
    ["https://github.com/o/r/", "o/r"],
    ["git@github.com:o/r.git", "o/r"],
    ["https://github.com/o/r.git\n", "o/r"],
  ])("%j -> %j", (url, expected) => {
    expect(parseRepoSlugFromUrl(url, "fallback")).toBe(expected);
  });
});

describe("resolveDefaultGitTimeoutMs", () => {
  it.each([
    [undefined, 15_000],
    ["45000", 45_000],
    ["0", 15_000],
    ["slow", 15_000],
  ])("OWLGATE_GIT_TIMEOUT_MS=%j -> %j", (value, expected) => {
    const prev = process.env["OWLGATE_GIT_TIMEOUT_MS"];
    try {
      if (value === undefined) delete process.env["OWLGATE_GIT_TIMEOUT_MS"];
      else process.env["OWLGATE_GIT_TIMEOUT_MS"] = value;
      expect(resolveDefaultGitTimeoutMs()).toBe(expected);
    } finally {
      if (prev === undefined) delete process.env["OWLGATE_GIT_TIMEOUT_MS"];
      else process.env["OWLGATE_GIT_TIMEOUT_MS"] = prev;
    }
  });
});
