import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadL2RulesFromYaml, PicomatchGlobMatcher } from "../../src/adapters/fs/l2-rules.js";
import { loadPolicy, loadTrustedBaselineL2Rules } from "../../src/adapters/fs/policy.js";
import { loadBuiltinRubrics, loadRepoRubricsAtRef } from "../../src/adapters/fs/rubrics.js";
import { getSharedTranscriptTokenResolver } from "../../src/adapters/fs/session-tokens.js";

const tempDirs: string[] = [];
afterEach(() => { while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

describe("Adapters FS caching and batched ref rubrics", () => {
  it("caches compiled globs, freezes memoized built-in assets, and invalidates L2 YAML on edit", () => {
    const matcher = new PicomatchGlobMatcher();
    expect(matcher.match("policy/l2-rules.yaml", "policy/l2-rules.yaml")).toBe(true);
    expect(matcher.match("contracts/schemas/**", "contracts/schemas/a.json")).toBe(true);
    expect(matcher.match("contracts/schemas/**", "src/a.ts")).toBe(false);

    const b1 = loadBuiltinRubrics(), origDocs = b1.docs.length;
    expect(origDocs).toBeGreaterThan(0); (b1.docs as unknown[]).pop();
    expect(() => { (b1.docs[0] as { version: number }).version = 99; }).toThrow();
    expect(loadBuiltinRubrics().docs).toHaveLength(origDocs);
    const l2a = loadTrustedBaselineL2Rules(), origGlobs = l2a.path_globs.length;
    (l2a.path_globs as unknown[]).pop();
    expect(() => { (l2a.path_globs[0] as { pattern: string }).pattern = "mutated"; }).toThrow();
    expect(loadTrustedBaselineL2Rules().path_globs).toHaveLength(origGlobs);
    const dir = mkdtempSync(join(tmpdir(), "owlgate-fs-cache-")); tempDirs.push(dir);
    const p1 = loadPolicy(dir, { ignoreGlobal: true }); expect(p1.ok).toBe(true);
    if (p1.ok) { (p1.policy.rules as unknown[]).length = 0; const p2 = loadPolicy(dir, { ignoreGlobal: true }); expect(p2.ok && p2.policy.rules.length).toBeGreaterThan(0); }
    const l2File = join(dir, "custom-l2.yaml");
    writeFileSync(l2File, "version: 1\npath_globs:\n  - id: G1\n    pattern: 'a/**'\n    reason: r1\ncommand_patterns: []\nchange_types: []\n", "utf8");
    expect(loadL2RulesFromYaml(l2File).path_globs.map((g) => g.pattern)).toEqual(["a/**"]);
    writeFileSync(l2File, "version: 1\npath_globs:\n  - id: G1\n    pattern: 'b/longer/**'\n    reason: r2\ncommand_patterns: []\nchange_types: []\n", "utf8");
    expect(loadL2RulesFromYaml(l2File).path_globs.map((g) => g.pattern)).toEqual(["b/longer/**"]);
  });

  it("batches loadRepoRubricsAtRef into 1..2 git spawns with byte-exact UTF-8 and per-entry batch error warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-rubric-batch-")), repo = join(dir, "repo");
    tempDirs.push(dir); mkdirSync(repo, { recursive: true });
    const git = (args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
    git(["init", "-q"]); git(["config", "user.email", "t@e.com"]); git(["config", "user.name", "T"]);
    writeFileSync(join(repo, "README.md"), "# hi\n", "utf8");
    git(["add", "."]); git(["commit", "-q", "-m", "empty"]);
    const emptySha = git(["rev-parse", "HEAD"]);
    mkdirSync(join(repo, ".owlgate", "rubrics"), { recursive: true });
    for (let i = 0; i < 3; i += 1) writeFileSync(join(repo, ".owlgate", "rubrics", `r${i}.md`), `---\nid: repo/r${i}\nversion: 1\ndescription: 多字节规则 ${i} — 🚀\nroles: [reviewer]\nstages: [review]\n---\n\n正文 ${i} — 校验字节偏移。\n`, "utf8");
    if (process.platform === "win32") { git(["add", "."]); git(["commit", "-q", "-m", "rubrics"]); expect(loadRepoRubricsAtRef(repo, git(["rev-parse", "HEAD"])).docs.map((d) => d.id)).toEqual(["repo/r0", "repo/r1", "repo/r2"]); return; }
    symlinkSync("../../README.md", join(repo, ".owlgate", "rubrics", "r1-link.md"));
    git(["add", "."]); git(["commit", "-q", "-m", "rubrics"]);
    const headSha = git(["rev-parse", "HEAD"]), realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    const binDir = join(dir, "bin"), logFile = join(dir, "spawns.log"), wrap = join(binDir, "git"), prevPath = process.env["PATH"];
    mkdirSync(binDir, { recursive: true });
    writeFileSync(wrap, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${logFile}"\nif [ "$1" = "cat-file" ] && [ -n "$OWLGATE_FAIL_CAT_FILE" ]; then exit 1; fi\nexec "${realGit}" "$@"\n`, "utf8");
    chmodSync(wrap, 0o755);
    try {
      process.env["PATH"] = `${binDir}${delimiter}${prevPath ?? ""}`;
      writeFileSync(logFile, "", "utf8"); expect(loadRepoRubricsAtRef(repo, emptySha).docs).toEqual([]);
      expect(readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean)).toEqual(["ls-tree"]);
      writeFileSync(logFile, "", "utf8"); const loaded = loadRepoRubricsAtRef(repo, headSha);
      expect(readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean)).toEqual(["ls-tree", "cat-file"]);
      expect(loaded.docs.map((d) => d.id)).toEqual(["repo/r0", "repo/r1", "repo/r2"]);
      expect(loaded.docs[2]?.description).toContain("多字节规则 2 — 🚀");
      expect(loaded.warnings.some((w) => w.includes("Rejected non-regular rubric entry (120000)"))).toBe(true);
      process.env["OWLGATE_FAIL_CAT_FILE"] = "1";
      const failed = loadRepoRubricsAtRef(repo, headSha);
      expect(failed.docs).toEqual([]);
      expect(failed.warnings.filter((w) => w.startsWith(`Failed to read ${headSha}:.owlgate/rubrics/`))).toHaveLength(3);
    } finally { delete process.env["OWLGATE_FAIL_CAT_FILE"]; process.env["PATH"] = prevPath; }
  });

  it("shares transcript resolvers per (home, env), updates on live append, and rescans on coarse-mtime miss", () => {
    const home = mkdtempSync(join(tmpdir(), "owlgate-shared-tok-")); tempDirs.push(home);
    const rA = getSharedTranscriptTokenResolver(home, {});
    expect(getSharedTranscriptTokenResolver(home, {})).toBe(rA);
    expect(getSharedTranscriptTokenResolver(home, { PI_CODING_AGENT_SESSION_DIR: "/custom" })).not.toBe(rA);
    expect(getSharedTranscriptTokenResolver(home, { PI_CODING_AGENT_DIR: "/alt" })).not.toBe(rA);
    const wt = "/work/live-app", claudeDir = join(home, ".claude", "projects", "-work-live-app"), f1 = join(claudeDir, "s1.jsonl");
    mkdirSync(claudeDir, { recursive: true });
    writeFileSync(f1, [JSON.stringify({ timestamp: "2026-12-10T10:00:01.000Z", sessionId: "s1" }), JSON.stringify({ type: "user", content: "task_1 term_1" }), JSON.stringify({ message: { id: "m1", usage: { input_tokens: 500, output_tokens: 100 } } })].join("\n") + "\n", "utf8");
    const round1 = [{ agent: "claude", startedAt: "2026-12-10T10:00:00.000Z", endedAt: "2026-12-10T10:05:00.000Z", sessionId: null, terminalHandle: "term_1", orcaTaskId: "task_1" }];
    expect(rA.resolveCaseRoundTranscripts(wt, round1).caseTokens).toBe(600);
    const dirSt = statSync(claudeDir);
    writeFileSync(f1, readFileSync(f1, "utf8") + JSON.stringify({ message: { id: "m2", usage: { input_tokens: 400, output_tokens: 50 } } }) + "\n", "utf8");
    utimesSync(claudeDir, dirSt.atime, dirSt.mtime);
    expect(rA.resolveCaseRoundTranscripts(wt, round1).caseTokens).toBe(1_050);
    writeFileSync(join(claudeDir, "s2.jsonl"), [JSON.stringify({ timestamp: "2026-12-10T10:20:01.000Z", sessionId: "s2" }), JSON.stringify({ type: "user", content: "task_2 term_2" }), JSON.stringify({ message: { id: "m1", usage: { input_tokens: 900, output_tokens: 100 } } })].join("\n") + "\n", "utf8");
    utimesSync(claudeDir, dirSt.atime, dirSt.mtime);
    expect(rA.resolveCaseRoundTranscripts(wt, [{ agent: "claude", startedAt: "2026-12-10T10:20:00.000Z", endedAt: "2026-12-10T10:25:00.000Z", sessionId: null, terminalHandle: "term_2", orcaTaskId: "task_2" }]).caseTokens).toBe(1_000);
  });
});
