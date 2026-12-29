import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { evaluatePrGovernance, readPrDiff } from "../../tools/check-pr-governance.js";
import { commitAll, createGitRepoTemplate } from "../helpers/git-template.js";

const workflows = join(import.meta.dirname, "../../.github/workflows");
const checkName = "PR Governance (ADR & Changeset)";

describe("R-11 PR declarations", () => {
  it("rechecks the same source diff in both directions when only a checkbox changes", () => {
    const repo = createGitRepoTemplate({ files: { "src/example.ts": "before\n" } });
    try {
      writeFileSync(join(repo.dir, "src/example.ts"), "after\n");
      commitAll(repo.dir, "change source without an ADR or changeset");
      const diff = readPrDiff(repo.dir, repo.headSha!);
      const check = (prBody: string) => evaluatePrGovernance({ ...diff, prBody });
      const body = "- [x] NO-USER-VISIBLE-CHANGE\n- [ ] ADR-REQUIRED: Added a port";

      expect(check(body).ok).toBe(true);
      for (const [edited, missing] of [
        [body.replace("[x]", "[ ]"), ".changeset/"],
        [body.replace("[ ]", "[x]"), "docs/adr/"],
      ] as const) {
        expect(check(edited)).toMatchObject({ ok: false, errors: [expect.stringContaining(missing)] });
        expect(check(body).ok).toBe(true);
      }
    } finally {
      repo.cleanup();
    }
  });

  it("keeps every edit in one required check without replacing or cancelling normal CI", () => {
    const files = readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file));
    const docs = files.map((file) => YAML.parse(readFileSync(join(workflows, file), "utf8")));
    const owners = docs.filter((doc) =>
      Object.values<{ name?: string }>(doc.jobs).some((job) => job.name === checkName),
    );
    expect(owners).toHaveLength(1);
    const [governance] = owners;
    expect(governance.on).toEqual({
      pull_request: {
        branches: ["main"],
        types: ["opened", "synchronize", "reopened", "edited"],
      },
      merge_group: { branches: ["main"] },
    });
    expect(governance.permissions).toEqual({ contents: "read" });
    expect(governance.concurrency).toEqual({
      group: "pr-governance-${{ github.ref }}",
      "cancel-in-progress": true,
    });
    expect(Object.keys(governance.jobs)).toEqual(["pr-governance"]);
    const job = governance.jobs["pr-governance"];
    expect(job.if).toBeUndefined();
    expect(job.steps).toContainEqual(expect.objectContaining({
      if: "github.event_name == 'pull_request'",
      uses: expect.stringMatching(/^actions\/checkout@/),
      with: { "fetch-depth": 0, "persist-credentials": false },
    }));
    expect(job.steps).toContainEqual(expect.objectContaining({
      if: "github.event_name == 'pull_request'",
      env: {
        PR_BASE_SHA: "${{ github.event.pull_request.base.sha }}",
        PR_HEAD_REPO: "${{ github.event.pull_request.head.repo.full_name }}",
        PR_BODY: "${{ github.event.pull_request.body }}",
      },
      run: "pnpm run check:pr-governance",
    }));
    expect(job.steps).toContainEqual(expect.objectContaining({
      if: "github.event_name == 'merge_group'",
      run: expect.stringMatching(/^echo /),
    }));

    const ci = docs.find((doc) => doc.name === "CI");
    expect(ci.on.pull_request).toEqual({ branches: ["main"] });
    expect(ci.on.merge_group).toEqual({ branches: ["main"] });
    expect(ci.concurrency.group).not.toBe(governance.concurrency.group);
    expect(ci.jobs.verify.name).toBe("Verify (${{ matrix.os }} · Node ${{ matrix.node }})");
    expect(ci.jobs["panel-shots"].name).toBe("Panel shots (Orca renderer)");
  });
});
