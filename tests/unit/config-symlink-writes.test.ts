import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installClientGuidanceHooks, uninstallClientGuidanceHooks } from "../../src/adapters/fs/client-hooks.js";
import { resolveWriteTarget } from "../../src/adapters/fs/path.js";
import { setPolicyKey } from "../../src/adapters/fs/policy-writer.js";

const isLink = (p: string) => lstatSync(p).isSymbolicLink();

describe.skipIf(process.platform === "win32")("config files kept in a dotfiles repo stay symlinks", () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), "owlgate-symlink-writes-")); mkdirSync(join(root, "dotfiles")); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("installs and removes Claude hooks through a symlinked settings.json", () => {
    const home = join(root, "home"), link = join(home, ".claude", "settings.json"), real = join(root, "dotfiles", "settings.json");
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(real, '{"theme":"dark"}\n');
    symlinkSync(real, link);

    expect(installClientGuidanceHooks("claude", { homeDir: home, env: {} }).updatedPaths).toEqual([link]);
    expect(isLink(link)).toBe(true);
    const installed = JSON.parse(readFileSync(real, "utf8")) as Record<string, unknown>;
    expect(installed["theme"]).toBe("dark");
    expect(installed["hooks"]).toBeDefined();

    uninstallClientGuidanceHooks("claude", { homeDir: home, env: {} });
    expect(isLink(link)).toBe(true);
    const removed = readFileSync(real, "utf8");
    expect(JSON.parse(removed)).toMatchObject({ theme: "dark" });
    expect(removed).not.toMatch(/owlgate/i);
  });

  it("writes the global policy through its symlink", () => {
    const real = join(root, "dotfiles", "owlgate.yaml"), link = join(root, "config", "policy.yaml");
    mkdirSync(join(root, "config"));
    writeFileSync(real, "version: 1\n");
    symlinkSync(real, link);
    const res = setPolicyKey({ scope: "global", key: "review.max_rounds", value: 4, env: { OWLGATE_GLOBAL_POLICY_PATH: link } });
    expect(res.ok).toBe(true);
    expect(isLink(link)).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("max_rounds: 4");
  });

  it("never follows a repo policy symlink that points outside the checkout", () => {
    const repo = join(root, "repo"), outside = join(root, "dotfiles", "victim.yaml");
    mkdirSync(join(repo, ".owlgate"), { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    writeFileSync(outside, "version: 1\n");
    symlinkSync(outside, join(repo, ".owlgate", "policy.yaml"));
    setPolicyKey({ repoRoot: repo, scope: "repo", key: "review.max_rounds", value: 4, env: { OWLGATE_GLOBAL_POLICY_PATH: join(root, "none.yaml") } });
    expect(readFileSync(outside, "utf8")).toBe("version: 1\n");
  });

  it("resolves plain files, live links and dangling links", () => {
    const file = join(root, "plain.json"), live = join(root, "live.json"), dangling = join(root, "dangling.json");
    writeFileSync(file, "{}");
    symlinkSync(file, live);
    symlinkSync("dotfiles/later.json", dangling);
    expect(resolveWriteTarget(file)).toBe(file);
    expect(resolveWriteTarget(live)).toBe(realpathSync(file));
    expect(resolveWriteTarget(dangling)).toBe(join(root, "dotfiles", "later.json"));
    expect(resolveWriteTarget(join(root, "missing.json"))).toBe(join(root, "missing.json"));
  });
});
