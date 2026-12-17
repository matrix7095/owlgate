import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRepoTemplate } from "../helpers/git-template.js";
import { runGit } from "../../src/adapters/git/index.js";
import { inspectPlanGate } from "../../src/apps/shared/plan-evidence.js";
import { evaluateLocalReviewGate } from "../../src/apps/shared/review-gate.js";

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
const APPROVED = "OwlGate-Scope-Approved: owner said yes";

function repo(files: Record<string, string>, opts: { origin?: boolean; branch?: string } = {}) {
  const tpl = createGitRepoTemplate({ files, ...(opts.branch ? { branch: opts.branch } : {}) });
  const stateDir = mkdtempSync(join(tmpdir(), "og-scope-state-"));
  cleanup.push(tpl.cleanup, () => rmSync(stateDir, { recursive: true, force: true }));
  const cwd = tpl.dir;
  const git = (...args: string[]) => runGit(cwd, args);
  if (opts.origin !== false) git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "feature");
  const update = (path: string, text: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const commit = (trailer?: string) => {
    git("add", "-A");
    git("commit", "-qm", "change", ...(trailer ? ["-m", trailer] : []));
    return git("rev-parse", "HEAD");
  };
  const gate = () => inspectPlanGate(cwd, git("rev-parse", "HEAD")).kind;
  const push = () => evaluateLocalReviewGate({
    repoRoot: cwd, v1DbPath: join(stateDir, "ledger.sqlite"),
    env: { OWLGATE_GLOBAL_POLICY_PATH: join(stateDir, "absent"), OWLGATE_STATE_DIR: stateDir }, event: "push",
  });
  return { cwd, git, update, commit, gate, push };
}

const inline = () => repo({ "AGENTS.md": "# Agents\n\n## Project Scope\nCook dishes.\n\n## Other\nKeep tests green.\n" });
const linked = () => repo({ "AGENTS.md": "## Project Scope\n[Scope](docs/scope.md)\n", "docs/scope.md": "Cook dishes.\n", "docs/other.md": "Design kitchens.\n" });

describe("scope lock without require_plan_for", () => {
  it("stops an inline scope edit and allows an unrelated AGENTS.md edit", () => {
    const a = inline();
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nCook dishes.\n\n## Other\nKeep tests green and fast.\n");
    a.commit();
    expect(a.gate()).toBe("off");
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nDesign kitchens.\n\n## Other\nKeep tests green and fast.\n");
    a.commit();
    expect(a.gate()).toBe("owner");
  });

  it("stops retargeting, removing or editing a linked scope", () => {
    const retarget = linked();
    retarget.update("AGENTS.md", "## Project Scope\n[Scope](docs/other.md)\n");
    retarget.commit();
    expect(retarget.gate()).toBe("owner");
    expect(retarget.push()).toMatchObject({ decision: "deny", reason: "plan_owner" });

    const removed = linked();
    removed.update("AGENTS.md", "# Agents\n");
    removed.commit();
    expect(removed.gate()).toBe("owner");

    const edited = linked();
    edited.update("docs/scope.md", "Cook dishes and design kitchens.\n");
    edited.commit();
    expect(edited.gate()).toBe("owner");
  });

  it("keeps a repository without an authority commit open", () => {
    const r = repo({ "AGENTS.md": "## Project Scope\nCook dishes.\n" }, { origin: false, branch: "trunk" });
    r.update("AGENTS.md", "## Project Scope\nDesign kitchens.\n");
    r.commit();
    expect(r.gate()).toBe("off");
  });
});

describe("owner approval trailer", () => {
  it("releases the scope the approved commit set, and only that scope", () => {
    const a = inline();
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nCook and plate dishes.\n\n## Other\nKeep tests green.\n");
    a.commit(APPROVED);
    expect(a.gate()).toBe("off");
    expect(a.push().reason).not.toBe("plan_owner");
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nCook, plate and design kitchens.\n\n## Other\nKeep tests green.\n");
    a.commit();
    expect(a.gate()).toBe("owner");
  });

  it("rejects an unapproved edit to a newly linked target after an approved retarget", () => {
    const r = linked();
    r.update("AGENTS.md", "## Project Scope\n[Scope](docs/other.md)\n");
    r.commit(APPROVED);
    expect(r.gate()).toBe("off");
    r.update("docs/other.md", "Design kitchens and sell appliances.\n");
    r.commit();
    expect(r.gate()).toBe("owner");
    expect(r.push()).toMatchObject({ decision: "deny", reason: "plan_owner" });
  });

  it("rejects an unapproved edit after an approved inline-to-link conversion", () => {
    const a = inline();
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\n[Scope](docs/scope.md)\n\n## Other\nKeep tests green.\n");
    a.update("docs/scope.md", "Cook dishes.\n");
    a.commit(APPROVED);
    expect(a.gate()).toBe("off");
    a.update("docs/scope.md", "Cook dishes and design kitchens.\n");
    a.commit();
    expect(a.gate()).toBe("owner");
  });

  it("ignores an empty trailer value", () => {
    const a = inline();
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nDesign kitchens.\n\n## Other\nKeep tests green.\n");
    a.commit("OwlGate-Scope-Approved:");
    expect(a.gate()).toBe("owner");
  });

  it("never releases removal of a required plan pattern", () => {
    const r = repo({ ".owlgate/policy.yaml": 'version: 1\noracle:\n  require_plan_for: ["guard/**"]\n', "AGENTS.md": "## Project Scope\nCook dishes.\n" });
    r.update(".owlgate/policy.yaml", "version: 1\n");
    r.commit(APPROVED);
    expect(r.gate()).toBe("owner");
  });

  it("rejects a later edit that splits an approved scope into two sections", () => {
    const a = repo({ "AGENTS.md": "## Project Scope\nCook dishes.\nDo not design kitchens.\n" });
    a.update("AGENTS.md", "## Project Scope\nCook dishes.\nNever design kitchens.\n");
    a.commit(APPROVED);
    expect(a.gate()).toBe("off");
    a.update("AGENTS.md", "## Project Scope\nCook dishes.\n## Project Scope\nNever design kitchens.\n");
    a.commit();
    expect(a.gate()).toBe("owner");
  });

  it("fails closed when Git cannot compare, but stays open without shared history", () => {
    const a = inline();
    a.update("AGENTS.md", "# Agents\n\n## Project Scope\nDesign kitchens.\n");
    const head = a.commit();
    expect(inspectPlanGate(a.cwd, "0".repeat(40)).kind).toBe("unknown");
    a.git("switch", "-q", "--orphan", "pages");
    a.update("AGENTS.md", "## Project Scope\nDesign kitchens.\n");
    const orphan = a.commit();
    expect(inspectPlanGate(a.cwd, orphan).kind).toBe("off");
    expect(inspectPlanGate(a.cwd, head).kind).toBe("owner");
  });

  it("fails closed when the linked scope cannot be read", () => {
    const r = linked();
    unlinkSync(join(r.cwd, "docs/scope.md"));
    symlinkSync("other.md", join(r.cwd, "docs/scope.md"));
    r.commit(APPROVED);
    expect(r.gate()).toBe("unknown");
  });
});
