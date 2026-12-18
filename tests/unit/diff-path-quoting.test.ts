import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { runPinnedDiff } from "../../src/apps/shared/clean-sync.js";
import { filterGeneratedUnifiedDiff } from "../../src/kernel/review-diff.js";
import { extractUnifiedDiffPath, normalizeRepoPath, splitUnifiedDiffSections, unquoteGitPath } from "../../src/kernel/utils.js";

const NAMES = ["plain.txt", "café/menü.txt", "密钥/配置.env", "tab\there.txt", 'quote"d.txt', "back\\slash.txt", "emoji 🦉.md"];

describe("diff paths with characters git quotes", () => {
  let repo: string, base: string, head: string;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: join(repo, "..", "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "0" } }).trim();

  beforeAll(() => {
    const root = mkdtempSync(join(tmpdir(), "owlgate-diff-quote-"));
    repo = join(root, "repo"); mkdirSync(repo);
    writeFileSync(join(root, "gitconfig"), "[user]\n\tname = T\n\temail = t@e.com\n");
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, "README"), "x\n"); git("add", "-A"); git("commit", "-q", "-m", "base");
    base = git("rev-parse", "HEAD");
    for (const n of NAMES) {
      if (process.platform === "win32" && /[\t"\\]/.test(n)) continue;
      mkdirSync(join(repo, n, ".."), { recursive: true });
      writeFileSync(join(repo, n), "hello\n");
    }
    git("add", "-A"); git("commit", "-q", "-m", "names");
    head = git("rev-parse", "HEAD");
  });
  afterAll(() => rmSync(join(repo, ".."), { recursive: true, force: true }));

  it.each([true, false])("reads every file name back exactly (core.quotePath=%s)", (quotePath) => {
    const diff = git("-c", `core.quotePath=${quotePath}`, "diff", base, head);
    const paths = splitUnifiedDiffSections(diff).map((s) => extractUnifiedDiffPath(s)).sort();
    const expected = NAMES.filter((n) => process.platform !== "win32" || !/[\t"\\]/.test(n)).sort();
    expect(paths).toEqual(expected);
  });

  it("reads deleted and renamed quoted paths", () => {
    git("mv", "café/menü.txt", "café/größe.txt"); git("rm", "-q", "密钥/配置.env"); git("commit", "-q", "-m", "move");
    const diff = git("-c", "core.quotePath=true", "diff", "-M", head, "HEAD");
    const paths = splitUnifiedDiffSections(diff).map((s) => extractUnifiedDiffPath(s)).sort();
    expect(paths).toEqual(["café/größe.txt", "密钥/配置.env"].sort());
  });

  it("filters a generated file whose name git quotes", () => {
    const diff = git("-c", "core.quotePath=true", "diff", base, head);
    const out = filterGeneratedUnifiedDiff(diff, ["密钥/**"], new PicomatchGlobMatcher());
    expect(out).toContain("# Omitted generated artifact diff(s): 密钥/配置.env");
  });

  it("pinned diffs ignore colour, external diff and prefix settings", () => {
    git("config", "color.ui", "always"); git("config", "diff.noprefix", "true"); git("config", "diff.external", "false");
    try {
      const diff = runPinnedDiff(repo, base, head);
      expect(diff).not.toContain("\u001b[");
      expect(splitUnifiedDiffSections(diff).map((s) => extractUnifiedDiffPath(s))).toContain("plain.txt");
    } finally { git("config", "--unset", "color.ui"); git("config", "--unset", "diff.noprefix"); git("config", "--unset", "diff.external"); }
  });

  it("rejects malformed escapes and normalizes leading separators", () => {
    expect(unquoteGitPath("a\\303\\251")).toBe("aé");
    expect(unquoteGitPath("bad\\q")).toBeNull();
    expect(unquoteGitPath("trailing\\")).toBeNull();
    expect(normalizeRepoPath(" \\.owlgate\\policy.yaml")).toBe(".owlgate/policy.yaml");
    expect(normalizeRepoPath("//src/a.ts ")).toBe("src/a.ts");
  });
});
