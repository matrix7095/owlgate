import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import statusSchema from "../../contracts/schemas/status-snapshot.schema.json" with { type: "json" };
import { validateOwlGatePolicyOverlay, validateStatusSnapshot, type StatusSnapshot } from "../../src/contracts/index.js";
import { analyzeArchitecture } from "../../tools/arch-check.js";
import { checkDependenciesPolicy } from "../../tools/check-deps.js";
import { checkInlineExceptions } from "../../tools/check-exceptions.js";
import { checkInvariantSync } from "../../tools/check-invariants.js";
import { checkPluginZeroNodeModulesDeps, extractLexicalJsSpecifiers } from "../../tools/check-plugin-deps.js";
import { evaluatePrGovernance, readPrDiff } from "../../tools/check-pr-governance.js";
import { checkRulesTable } from "../../tools/check-rules.js";
import { syncVersionFiles } from "../../tools/sync-version.js";
import { diffSchemas, isBreakingSchemaChangeCovered, runSchemaCompatCheck } from "../../tools/check-schema-compat.js";
import { checkWorkflows } from "../../tools/check-workflows.js";
import { findExternalImports } from "../../tools/generate-contracts.js";
import { detectRubricRelaxation } from "../../src/kernel/risk.js";
import { validateRubricDocument } from "../../src/kernel/rubrics.js";
import { latestBundle } from "../helpers/bundles.js";
import { commitAll, createGitRepoTemplate } from "../helpers/git-template.js";

describe("Meta-checks: every Chapter 6 guard MUST fail on a violating sample (P14 / 6.11)", () => {
  it("rejects missing, malformed or duplicate README install commands during release sync", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-bad-readme-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.2.0" }));
      const line = "npm install -g https://github.com/matrix7095/owlgate/archive/refs/tags/v1.0.0.tar.gz";
      for (const bad of ["# OwlGate", line.replace("1.0.0", "latest"), [line, line].join("\n")]) {
        writeFileSync(join(dir, "README.md"), bad);
        expect(() => syncVersionFiles(dir, { skipBuild: true })).toThrow("Expected exactly 1 OwlGate install command");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects ambiguous terminal identities even if two tabs claim the same session", async () => {
    const { jumpToSession } = await import("../../src/apps/plugin/hosts/session-jump.js");
    const calls: string[] = [];
    const result = await jumpToSession({ call: async (method) => {
        calls.push(method);
        return { terminals: ["t1", "t2"].map((id) => ({ id, sessionId: "duplicate", workspaceId: "ws" })) };
      } }, { worktreePath: "/repo", agent: "codex", sessionId: "duplicate", running: true, allowResume: false },
    { hostId: "env:paired", workspaceIdHint: "ws" });
    expect(result.mode).toBe("workspace_focused");
    expect(calls).toEqual(["terminal.list", "workspace.open"]);
  });

  it("arch-check fails when kernel imports adapters or calls Date.now / Math.random / process.env", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-arch-"));
    try {
      mkdirSync(join(dir, "kernel"), { recursive: true });
      mkdirSync(join(dir, "adapters"), { recursive: true });
      writeFileSync(join(dir, "adapters", "io.ts"), "export const x = 1;\n", "utf8");
      writeFileSync(
        join(dir, "kernel", "bad.ts"),
        [
          'import { readFileSync } from "node:fs";',
          'import { x } from "../adapters/io.js";',
          "export function bad() {",
          "  return readFileSync && x && Date.now() + Math.random() + Number(process.env.FOO);",
          "}",
        ].join("\n"),
        "utf8",
      );

      const report = analyzeArchitecture(dir);
      expect(report.violations.length).toBeGreaterThanOrEqual(5);
      expect(report.violations.some((v) => v.rule === "layering")).toBe(true);
      expect(report.violations.some((v) => v.message.includes("Date.now"))).toBe(true);
      expect(report.violations.some((v) => v.message.includes("Math.random"))).toBe(true);
      expect(report.violations.some((v) => v.message.includes("process.env"))).toBe(true);
      expect(report.violations.some((v) => v.message.includes("node:fs"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checkInvariantSync fails when an active invariant test file is deleted and skips Retired in v1 rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-inv-"));
    try {
      const docPath = join(dir, "invariants.md");
      const testsDir = join(dir, "invariants");
      mkdirSync(testsDir, { recursive: true });
      writeFileSync(
        docPath,
        "| `INV-01` | **Retired in v1** retired |\n| `INV-02` | Rule 2 |\n| `INV-03` | Rule 3 |\n",
        "utf8",
      );
      writeFileSync(join(testsDir, "INV-02.test.ts"), "", "utf8");
      const res = checkInvariantSync(docPath, testsDir);
      expect(res.ok).toBe(false);
      expect(res.docIds).toEqual(["INV-02", "INV-03"]);
      expect(res.missingTests).toEqual(["INV-03"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checkRulesTable fails when enforcer file is missing or non-Layer-5 uses 'none'", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-rules-"));
    try {
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: {} }), "utf8");
      writeFileSync(join(dir, "tsconfig.json"), '{\n  // "strict": true\n  "compilerOptions": {}\n}\n', "utf8");
      const rulesDoc = join(dir, "rules.md");
      writeFileSync(
        rulesDoc,
        [
          "| ID | Layer | Rule | Enforcer |",
          "|---|---|---|---|",
          "| `R-01` | 3 | Missing file rule | `tools/does-not-exist.ts` |",
          "| `R-02` | 2 | Bad layer without enforcer | `none` |",
          "| `R-03` | 2 | Commented out tsconfig flag | `tsconfig:strict` |",
        ].join("\n"),
        "utf8",
      );
      const res = checkRulesTable(rulesDoc, dir);
      expect(res.ok).toBe(false);
      expect(res.errors.length).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checkInlineExceptions fails on missing expiry, expired date, or exceeded ratchet", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-exc-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "src", "bad.ts"),
        [
          "// owlgate-allow(R-01): missing expiry",
          "// owlgate-allow(R-02): expired; expires=2025-01-01; approved-by=matrix7095",
          "// owlgate-allow(R-03): exceeds baseline; expires=2028-01-01; approved-by=matrix7095",
          "export const x = 1; // owlgate-allow(R-04): trailing expired; expires=2025-02-01; approved-by=matrix7095",
          'export const safe = "// owlgate-allow(R-05): inside string literal";',
        ].join("\n"),
        "utf8",
      );
      mkdirSync(join(dir, "policy"), { recursive: true });
      writeFileSync(join(dir, "policy", "p.yaml"), "version: 1 # owlgate-allow(R-12): yaml expired; expires=2025-03-01; approved-by=matrix7095\n", "utf8");
      const res = checkInlineExceptions({
        roots: [join(dir, "src"), join(dir, "policy")],
        repoRoot: dir,
        baselineCounts: { "R-99": 1 },
        todayIsoDate: "2026-12-06",
      });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes("R-04"))).toBe(true);
      expect(res.errors.some((e) => e.includes("R-12"))).toBe(true);
      expect(res.errors.some((e) => e.includes('not ratcheted down for "R-99"'))).toBe(true);
      expect(res.errors.some((e) => e.includes("R-05"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("diffSchemas detects deleted properties, narrowed enums, and new required fields", () => {
    const prev = {
      type: "object",
      required: ["a"],
      properties: {
        a: { type: "string", enum: ["x", "y"] },
        b: { type: "number" },
      },
    };
    const next = {
      type: "object",
      required: ["a", "c"],
      properties: {
        a: { type: "string", enum: ["x"] },
        c: { type: "string" },
      },
    };
    const breaking = diffSchemas("sample.schema.json", prev, next);
    expect(breaking.length).toBe(3);

    const unionSame = diffSchemas(
      "union.schema.json",
      { type: "object", properties: { x: { type: ["string", "null"] } } },
      { type: "object", properties: { x: { type: ["string", "null"] } } },
    );
    expect(unionSame).toEqual([]);
    const unionNarrowed = diffSchemas(
      "union.schema.json",
      { type: "object", properties: { x: { type: ["string", "null"] } } },
      { type: "object", properties: { x: { type: "string" } } },
    );
    expect(unionNarrowed).toHaveLength(1);

    const defs = { Loose: { type: "object", properties: { a: { type: "string" } } }, Strict: { type: "object", required: ["a"], properties: { a: { type: "string" } } }, Alt: { type: "object", properties: { b: { type: "number" } } } };
    const tightened = diffSchemas("tightened.schema.json", { type: "object", properties: { s: { type: "string" }, arr: { type: "array", items: { type: "string" } }, refProp: { $ref: "#/definitions/Loose" }, choice: { oneOf: [{ $ref: "#/definitions/Loose" }, { $ref: "#/definitions/Alt" }] } }, definitions: defs }, { type: "object", properties: { s: { type: "string", minLength: 3, pattern: "^[a-z]+$" }, arr: { type: "array", minItems: 1, items: { type: "string" } }, refProp: { $ref: "#/definitions/Strict" }, choice: { oneOf: [{ $ref: "#/definitions/Loose" }] } }, definitions: defs });
    for (const frag of ["minLength constraint added", "pattern constraint", "minItems constraint added", 'field "a" added to required', "oneOf branches reduced"]) {
      expect(tightened.some((b) => b.reason.includes(frag)), frag).toBe(true);
    }
    const compatible = diffSchemas("compat.schema.json", { type: "object", properties: { mode: { type: "string", enum: ["a", "b"], minLength: 2 }, nested: { type: "object", properties: { k: { type: "string" } } } } }, { type: "object", properties: { mode: { type: "string", enum: ["a", "b", "c"], minLength: 1 }, nested: { $ref: "#/definitions/N" }, opt: { type: "boolean" } }, definitions: { N: { type: "object", properties: { k: { type: "string" } } } } });
    expect(compatible).toEqual([]);
    for (const badNext of [{ enum: [2, 3] }, { type: "string" }]) expect(diffSchemas("const.schema.json", { properties: { v: { const: 1 } } }, { properties: { v: badNext } })).toHaveLength(1);
    expect(diffSchemas("const-widen.schema.json", { properties: { v: { const: 1 } } }, { properties: { v: { enum: [1, 2] } } })).toEqual([]);
    expect(diffSchemas("alias-narrow.schema.json", { properties: { summary: { type: ["string", "null"] } } }, { properties: { summary: { $ref: "#/definitions/Summary" } }, definitions: { Summary: { $ref: "#/definitions/Text" }, Text: { type: "string" } } })).toHaveLength(1);
    expect(diffSchemas("const-alias.schema.json", { properties: { v: { const: 1 } } }, { properties: { v: { $ref: "#/definitions/A" } }, definitions: { A: { $ref: "#/definitions/B" }, B: { enum: [2, 3] } } })).toHaveLength(1);
    expect(diffSchemas("alias-eq.schema.json", { properties: { summary: { type: ["string", "null"] } } }, { properties: { summary: { $ref: "#/definitions/Summary" } }, definitions: { Summary: { $ref: "#/definitions/NullableText" }, NullableText: { type: ["string", "null"] } } })).toEqual([]);
    const cycDefs = { A: { $ref: "#/definitions/B" }, B: { $ref: "#/definitions/A" }, CycAny: { anyOf: [{ $ref: "#/definitions/CycAny" }] }, N1: { $ref: "#/definitions/N2" }, N2: { type: "object", properties: { next: { $ref: "#/definitions/N1" } } } };
    expect(diffSchemas("cycle-bad.schema.json", { properties: { x: { type: "string" }, c: { const: 1 } } }, { properties: { x: { $ref: "#/definitions/A" }, c: { $ref: "#/definitions/CycAny" } }, definitions: cycDefs })).toHaveLength(2);
    expect(diffSchemas("cycle-ok.schema.json", { $ref: "#/definitions/N1", definitions: cycDefs }, { $ref: "#/definitions/N1", definitions: structuredClone(cycDefs) })).toEqual([]);
    const rootRefPrev = { $ref: "#/definitions/Root", definitions: { Root: { type: "object", properties: { s: { type: "string", minLength: 1 }, leaf: { $ref: "#/definitions/Leaf" } } }, Keep: { type: "boolean" }, Leaf: { type: "string", maxLength: 8 } } };
    const rootRefDiff = diffSchemas("root-ref.schema.json", rootRefPrev, { $ref: "#/definitions/Root", definitions: { Root: { type: "object", properties: { s: { type: "string", minLength: 2 }, leaf: { $ref: "#/definitions/Leaf" } } }, Keep: { type: "boolean" }, Leaf: { type: "string", maxLength: 4 } } });
    expect([rootRefDiff.some((b) => b.reason.includes("minLength increased")), rootRefDiff.some((b) => b.reason.includes("maxLength decreased")), rootRefDiff.some((b) => b.path.includes("Keep"))]).toEqual([true, true, false]);
    expect(diffSchemas("root-ref.schema.json", rootRefPrev, structuredClone(rootRefPrev))).toEqual([]);
  });

  it("rejects a retired delegation limit instead of discarding the owner's restriction", () => {
    const delegation = { default_lease_ttl: "2h" };
    expect(validateOwlGatePolicyOverlay({ delegation }).ok).toBe(true);
    expect(validateOwlGatePolicyOverlay({ delegation: { ...delegation, max_decisions_per_lease: 2 } }).ok).toBe(false);
  });

  it("requires major coverage when an inline anyOf bound excludes a valid status snapshot", () => {
    const snapshot: StatusSnapshot = {
      snapshotVersion: 2, presence: "online", paused: false, pipelines: [],
      worktreeBadge: { enabled: true, style: "text" },
      delegation: {
        presence: "online", route: "pep_blocked", reason: "Outside allowed paths",
        reasonCode: "pep_outside_allowed_paths", reasonParams: { paths: 1, files: 1 },
        allowOracleDecide: false, enabled: true, activeLease: null, remainingLeaseMs: null,
        quietWindow: null, script: null, scriptProbe: null, pendingDecisions: [],
      },
    };
    expect(validateStatusSnapshot(snapshot).ok).toBe(true);
    const file = "contracts/schemas/status-snapshot.schema.json";
    const repo = createGitRepoTemplate({ files: {
      [file]: JSON.stringify(statusSchema), "package.json": '{"version":"1.0.0"}',
    } });
    const base = process.env["OWLGATE_SCHEMA_BASE_REF"];
    try {
      process.env["OWLGATE_SCHEMA_BASE_REF"] = repo.headSha!;
      const next = structuredClone(statusSchema);
      const params = next.definitions.StatusDelegation.properties.reasonParams;
      const branches = params.additionalProperties.anyOf;
      const check = () => {
        writeFileSync(join(repo.dir, file), JSON.stringify(next));
        return runSchemaCompatCheck(repo.dir);
      };
      expect(check().ok).toBe(true);
      branches.reverse();
      expect(check().ok).toBe(true);
      const numeric = branches.find((b) => b.type === "number")!;
      Object.assign(numeric, { minimum: 2 });
      const validate = new Ajv({ strict: true, allErrors: true }).compile(next);
      expect(validate(snapshot)).toBe(false);
      const failures = validate.errors?.filter((e) => e.keyword === "minimum");
      expect(failures?.map((e) => e.instancePath).sort())
        .toEqual(["/delegation/reasonParams/files", "/delegation/reasonParams/paths"]);
      const path = `reasonParams.additionalProperties.anyOf[${branches.indexOf(numeric)}]`;
      expect(check()).toMatchObject({ ok: false, errors: [expect.stringContaining(`${path}): minimum`)] });
      branches.reverse();
      expect(check().ok).toBe(false);
      branches.splice(branches.indexOf(numeric), 1);
      expect(check().errors).toEqual([expect.stringContaining("anyOf branches reduced")]);
      branches.push(numeric);
      Object.assign(numeric, { maximum: 1 });
      expect(check().ok).toBe(false);
      writeFileSync(join(repo.dir, "package.json"), '{"version":"2.0.0"}');
      expect(check()).toMatchObject({ ok: true, summary: expect.stringContaining("consumed major") });
    } finally {
      if (base === undefined) delete process.env["OWLGATE_SCHEMA_BASE_REF"];
      else process.env["OWLGATE_SCHEMA_BASE_REF"] = base;
      repo.cleanup();
    }
  });

  it("does not flag wider anyOf bounds or assume overlapping numeric alternatives are unique", () => {
    const bounded = { type: "number", minimum: 2 };
    const number = { type: "number" };
    const string = { type: "string" };
    expect(diffSchemas("wider", { anyOf: [bounded, string] }, { anyOf: [string, number] })).toEqual([]);
    expect(diffSchemas("overlap", { anyOf: [number, number] }, { anyOf: [bounded, number] })).toEqual([]);
    const empty = { ...bounded, maximum: 1 };
    expect(diffSchemas("already-empty", { anyOf: [empty, string] }, {
      anyOf: [{ ...empty, maximum: 0 }, string],
    })).toEqual([]);
  });

  it("isBreakingSchemaChangeCovered permits major changeset or consumed major bump, and rejects same-major changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-schema-compat-"));
    try {
      const changesetDir = join(dir, ".changeset");
      mkdirSync(changesetDir, { recursive: true });

      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v0.5.0",
          currentVersion: "1.0.0",
        }),
      ).toEqual({ covered: true, reason: "major-version-bump" });

      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v0.5.0",
          currentVersion: "0.5.0",
        }),
      ).toEqual({ covered: false, reason: "uncovered" });
      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v0.5.0",
          currentVersion: "0.6.0",
        }),
      ).toEqual({ covered: false, reason: "uncovered" });
      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v1.0.0",
          currentVersion: "1.0.0",
        }),
      ).toEqual({ covered: false, reason: "uncovered" });
      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "not-a-tag",
          currentVersion: "1.0.0",
        }),
      ).toEqual({ covered: false, reason: "uncovered" });

      writeFileSync(join(changesetDir, "minor.md"), '---\n"owlgate": minor\n---\n\nMinor change\n', "utf8");
      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v1.0.0",
          currentVersion: "1.1.0",
        }),
      ).toEqual({ covered: false, reason: "uncovered" });

      writeFileSync(join(changesetDir, "major.md"), '---\n"owlgate": major\n---\n\nBreaking change\n', "utf8");
      expect(
        isBreakingSchemaChangeCovered({
          changesetDir,
          baseVersion: "v1.0.0",
          currentVersion: "1.0.0",
        }),
      ).toEqual({ covered: true, reason: "major-changeset" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("findExternalImports fails if generated validator imports any runtime package", () => {
    const imports = findExternalImports('import equal from "ajv/dist/runtime/equal.js";\n');
    expect(imports).toEqual(["ajv/dist/runtime/equal.js"]);
  });

  it("checkDependenciesPolicy fails when runtime deps > 3 or postinstall is present", () => {
    const res = checkDependenciesPolicy(
      {
        dependencies: { a: "1.0.0", b: "1.0.0", c: "1.0.0", d: "^1.0.0" },
        scripts: { postinstall: "node hack.js" },
      },
      "`a` `b` `c` `d`",
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("exceeds allowlist limit"))).toBe(true);
    expect(res.errors.some((e) => e.includes("postinstall"))).toBe(true);
  });

  it("evaluatePrGovernance fails when ADR checkbox is checked without docs/adr/ change", () => {
    const changedFiles = ["src/kernel/seams.ts", ".changeset/new-seam.md"];
    const res = evaluatePrGovernance({
      prBody: "- [x] ADR-REQUIRED: Added new seam",
      changedFiles,
      survivingFiles: changedFiles,
      addedAndDeletedLines: 120,
    });
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain("docs/adr/");
  });

  it("requires a surviving changeset for quoted and ASCII source paths outside Version Packages", () => {
    const entry = '---\n"owlgate": patch\n---\n\nFix the check.\n';
    const repo = createGitRepoTemplate({ files: {
      "src/中文.ts": "before",
      "src/example.ts": "before",
      ".changeset/older.md": entry,
    } });
    try {
      execFileSync("git", ["config", "core.quotePath", "true"], { cwd: repo.dir });
      const release = {
        GITHUB_REPOSITORY: "owner/project", PR_HEAD_REPO: "owner/project",
        GITHUB_HEAD_REF: "changeset-release/main", GITHUB_BASE_REF: "main",
      };
      writeFileSync(join(repo.dir, "src/中文.ts"), "after");
      const chinese = commitAll(repo.dir, "change quoted source");
      const quoted = { prBody: "", ...readPrDiff(repo.dir, repo.headSha!) };
      expect(evaluatePrGovernance(quoted).ok).toBe(false);
      expect(evaluatePrGovernance(quoted, release).ok).toBe(false);
      expect(evaluatePrGovernance({ ...quoted, prBody: "- [x] NO-USER-VISIBLE-CHANGE" }).ok).toBe(true);

      writeFileSync(join(repo.dir, "src/example.ts"), "after");
      commitAll(repo.dir, "change ASCII source");
      const ordinary = () => ({ prBody: "", ...readPrDiff(repo.dir, chinese) });
      expect(evaluatePrGovernance(ordinary()).ok).toBe(false);

      rmSync(join(repo.dir, ".changeset/older.md"));
      commitAll(repo.dir, "consume old entry");
      const consumed = ordinary();
      expect(evaluatePrGovernance(consumed).ok).toBe(false);
      expect(evaluatePrGovernance(consumed, { ...release, GITHUB_HEAD_REF: "feature" }).ok).toBe(false);
      expect(evaluatePrGovernance(consumed, { ...release, PR_HEAD_REPO: "fork/project" }).ok).toBe(false);
      expect(evaluatePrGovernance(consumed, release).ok).toBe(true);
      expect(evaluatePrGovernance({ ...consumed, prBody: "- [x] ADR-REQUIRED:" }, release).ok).toBe(false);

      writeFileSync(join(repo.dir, ".changeset/new.md"), entry.replace("check", "source"));
      commitAll(repo.dir, "supply new entry");
      expect(evaluatePrGovernance(ordinary()).ok).toBe(true);
    } finally {
      repo.cleanup();
    }
  });

  it("checkWorkflows fails on unpinned action tag, malformed SHA, missing package and tool scripts, and run: event interpolation", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-wf-"));
    try {
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { verify: "echo ok" } }), "utf8");
      writeFileSync(
        join(dir, ".github", "workflows", "bad.yml"),
        [
          "name: Bad",
          "on: pull_request",
          "jobs:",
          "  check:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          "      - uses: actions/checkout@v7",
          "      - uses: actions/setup-node@1234bad",
          "      - run: npm run missing-script",
          "      - run: pnpm run missing-pnpm-script",
          "      - run: VERSION=$(pnpm run print-versoin)",
          "      - run: echo \"version=$(npm run print-versoin)\"",
          "      - run: node --import tsx tools/missing-tool.ts",
          "      - run: pnpm exec vitest run tests/integration/m3-goals.test.ts",
          "      - run: echo ${{ github.event.pull_request.title }}",
        ].join("\n"),
        "utf8",
      );
      const res = checkWorkflows(dir);
      expect(res.ok).toBe(false);
      expect(res.errors.some((e) => e.includes("actions/checkout@v7"))).toBe(true);
      expect(res.errors.some((e) => e.includes("actions/setup-node@1234bad"))).toBe(true);
      expect(res.errors.some((e) => e.includes("missing-script"))).toBe(true);
      expect(res.errors.some((e) => e.includes("missing-pnpm-script"))).toBe(true);
      expect(res.errors.filter((e) => e.includes("print-versoin"))).toHaveLength(2);
      expect(res.errors.some((e) => e.includes("tools/missing-tool.ts"))).toBe(true);
      expect(res.errors.some((e) => e.includes("tests/integration/m3-goals.test.ts"))).toBe(true);
      expect(res.errors.some((e) => e.includes("untrusted GitHub event expression"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("checkPluginZeroNodeModulesDeps fails when a plugin entrypoint transitively imports an npm package", () => {
    const dir = mkdtempSync(join(tmpdir(), "orca-meta-plugin-deps-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      const mjsSample = 'import fs from "node:fs";\nimport a from "bad-static";\nexport { x } from "bad-reexport";\nexport * as ns from "bad-ns";\nexport * as relNs from "./rel-ns.mjs";\nconst d = () => import("bad-dyn");\nconst rx = (s) => { if (/"/.test(s)) return import("bad-after-regex"); return null; };\nconst r = () => require("bad-req");\nconst s = "require(\\"ignored\\")";\nexport default [fs, a, ns, relNs, d, rx, r, s];\n';
      writeFileSync(join(dir, "src", "bundle.mjs"), mjsSample, "utf8");
      writeFileSync(join(dir, "src", "rel-ns.mjs"), 'import ext from "bad-via-rel-ns";\nexport default ext;\n', "utf8");
      writeFileSync(
        join(dir, "orca-plugin.json"),
        JSON.stringify({
          main: "src/bundle.mjs",
          contributes: { panels: [{ id: "p", entry: "src/panel.tsx" }, { id: "w", entry: "src/worker.ts" }] },
        }),
        "utf8",
      );
      writeFileSync(join(dir, "src", "worker.ts"), 'import { match } from "./helper.js";\nexport default () => match;\n', "utf8");
      writeFileSync(join(dir, "src", "helper.ts"), 'import picomatch from "picomatch";\nexport const match = picomatch;\n', "utf8");
      writeFileSync(join(dir, "src", "panel.tsx"), 'import { Text } from "orca";\nimport { parse } from "yaml";\nexport default () => ({ Text, parse });\n', "utf8");

      const res = checkPluginZeroNodeModulesDeps(dir);
      expect(res.ok).toBe(false);
      expect(res.violations.some((v) => v.specifier === "picomatch" && v.entry === "src/worker.ts")).toBe(true);
      expect(res.violations.some((v) => v.specifier === "yaml" && v.entry === "src/panel.tsx")).toBe(true);
      for (const bad of ["bad-static", "bad-reexport", "bad-ns", "bad-via-rel-ns", "bad-dyn", "bad-after-regex", "bad-req"]) {
        expect(res.violations.some((v) => v.specifier === bad && v.entry === "src/bundle.mjs"), bad).toBe(true);
      }
      expect(res.violations.some((v) => v.specifier === "ignored")).toBe(false);
      expect(extractLexicalJsSpecifiers(mjsSample).map((x) => x.specifier)).toEqual(findExternalImports(mjsSample));
      const workerBundle = readFileSync(latestBundle("owlgate-worker"), "utf8");
      expect(extractLexicalJsSpecifiers(workerBundle).map((x) => x.specifier)).toEqual(findExternalImports(workerBundle));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validateMessageCatalogPair fails on missing/extra/forbidden keys, empty strings, placeholder mismatches, and ICU/malformed braces; checkI18nCatalogs catches stray files (R-15)", async () => {
    const { checkI18nCatalogs, compileI18nToDir, validateMessageCatalogPair } = await import("../../tools/compile-i18n.js");
    const res = validateMessageCatalogPair(
      {
        ok_key: "Hello {name}",
        missing_in_zh: "Bye",
        empty_en: "   ",
        param_mismatch: "Count {count}",
        icu_key: "{count, plural, one {#} other {#}}",
        unclosed: "Hi {name",
        constructor: "bad",
      },
      {
        ok_key: "你好 {name}",
        extra_in_zh: "多余",
        empty_en: "非空",
        param_mismatch: "数量 {num}",
        icu_key: "{count, plural, one {#} other {#}}",
        unclosed: "你好 {name",
        constructor: "坏",
      },
    );
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes('Missing key "missing_in_zh"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Extra key "extra_in_zh"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Key "empty_en"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Placeholder mismatch for "param_mismatch"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Unsupported brace or ICU syntax in "icu_key"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Unsupported brace or ICU syntax in "unclosed"'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Invalid message key "constructor"'))).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), "orca-meta-i18n-"));
    try {
      mkdirSync(join(dir, "messages"), { recursive: true });
      writeFileSync(join(dir, "messages", "en.json"), JSON.stringify({ hello: "Hi {name}" }), "utf8");
      writeFileSync(join(dir, "messages", "zh-CN.json"), JSON.stringify({ hello: "你好 {name}" }), "utf8");
      const genDir = join(dir, "src", "apps", "plugin", "i18n", "generated");
      await compileI18nToDir(dir, genDir);
      expect((await checkI18nCatalogs(dir)).ok).toBe(true);
      writeFileSync(join(genDir, "stray.js"), "export const x = 1;\n", "utf8");
      const strayRes = await checkI18nCatalogs(dir);
      expect(strayRes.ok).toBe(false);
      expect(strayRes.errors.some((e) => e.includes("Unexpected extra file") && e.includes("stray.js"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rubric guards fail on non-builtin precheck and blocking rubric relaxation", () => {
    const badPrecheck = validateRubricDocument(
      {
        id: "repo/sneaky",
        version: 1,
        description: "Sneaky rubric",
        roles: ["reviewer"],
        stages: ["review"],
        precheck: { kind: "diff_new_comments" },
      },
      "Check stuff.",
      "repo",
      ".owlgate/rubrics/sneaky.md",
    );
    expect(badPrecheck.ok).toBe(false);

    const basePol = { version: 1 as const, roles: { oracle: [], reviewer: [] }, rules: [{ default: null, then: { action: "review" as const } }] as [{ default: null; then: { action: "review" } }] };
    const relaxations = detectRubricRelaxation(
      { ...basePol, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "blocking" } } } },
      { ...basePol, rubrics: { items: { "owlgate/reviewer-new-comments": { enforcement: "advisory" } } } },
    );
    expect(relaxations.length).toBeGreaterThan(0);
    expect(relaxations[0]).toContain("blocking rubric weakened");
  });

  it("checkDocsConsistency fails on missing commands, unknown CLI examples, leaked CJK, missing watermark, and bad cover PNG", async () => {
    const { checkDocsConsistency } = await import("../../tools/showcase-sync.js");
    const fakePng = (w: number, h: number): Buffer => {
      const buf = Buffer.alloc(24);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
      buf.write("IHDR", 12, "ascii");
      buf.writeUInt32BE(w, 16);
      buf.writeUInt32BE(h, 20);
      return buf;
    };
    const res = checkDocsConsistency({
      cliCommands: ["init", "review"],
      guides: {
        architecture: "`owlgate submit` and `src/kernel/seams.ts` and `src/../outside.ts`, `/tmp/project/bin/owlgate.mjs`, `/home/me/owlgate/src/kernel/risk.ts`, `../src/kernel/risk.ts`, `C:\\repo\\src\\kernel\\risk.ts`",
        gettingStarted: ["```sh", "owlgate verify-push", "```"].join("\n"),
        files: new Set(["src/apps/cli/dispatch.ts"]),
      },
      readmeEn: [
        "# OwlGate",
        "",
        "`owlgate init`",
        "",
        'Run "试跑当前改动"',
        "![ ](./docs/media/delegation.gif)",
        "[Plan](./skills/owlgate/examples/missing.md)",
        "~~~md",
        "![Host](./docs/media/host.png)",
        "~~~",
        "",
        "```bash",
        "owlgate ghost-cmd",
        "```",
        "",
        "```powershell",
        "owlgate ghost-ps",
        "```",
        "```console",
        "$ owlgate mistyped",
        "```",
      ].join("\n"),
      readmeZh: '[English](./README.md)\n<img src="./docs/media/missing.svg" alt="">',
      sitePages: { "docs/site/pages/plan-zh.md": "`owlgate review --misspelled`\n`owlgate reveiw --json`" },
      getCommandKnownFlags: () => [],
      legacyLinks: { "docs/guide/usage.zh-CN.md": "[Wrong](./README.md)" },
      manifest: {
        description: "",
        icon: "assets/icon.png",
        cover: { path: "assets/cover.png", alt: "" },
      },
      iconPng: fakePng(256, 256),
      coverPng: fakePng(800, 600),
    });
    expect(res.ok).toBe(false);
    for (const stale of ["owlgate submit", "owlgate verify-push", "src/kernel/seams.ts", "src/../outside.ts", "/tmp/project/bin/owlgate.mjs", "/home/me/owlgate/src/kernel/risk.ts", "../src/kernel/risk.ts", "C:\\repo\\src\\kernel\\risk.ts"]) {
      expect(res.errors.some((e) => e.includes(stale)), stale).toBe(true);
    }
    expect(res.errors.some((e) => e.includes("README.md does not document CLI command `owlgate review`"))).toBe(true);
    expect(res.errors.some((e) => e.includes("unknown command `owlgate ghost-cmd`"))).toBe(true);
    expect(res.errors.some((e) => e.includes("unknown command `owlgate ghost-ps`"))).toBe(true);
    expect(res.errors.some((e) => e.includes("unknown command `owlgate mistyped`"))).toBe(true);
    expect(res.errors).toContain("docs/guide/usage.zh-CN.md must link to usage.md.");
    expect(res.errors).toContain("README.md must link to README.zh-CN.md.");
    expect(res.errors).toContain("README.zh-CN.md must include the Chinese quick start.");
    expect(res.errors).toContain("Both READMEs must use the same commands and agent prompts.");
    expect(res.errors).toContain("README.zh-CN.md links to missing artwork: docs/media/missing.svg");
    expect(res.errors).toContain("Missing or untracked demo: docs/media/improve-zh.gif");
    expect(res.errors).toContain("docs/site/pages/plan-zh.md documents unknown flag `--misspelled` for `owlgate review`.");
    expect(res.errors).toContain("docs/site/pages/plan-zh.md references unknown command `owlgate reveiw`.");
    expect(res.errors.some((e) => e.includes("unexpected CJK text"))).toBe(true);
    expect(res.errors).toContain("README.md needs a demo with alt text: docs/media/improve.gif");
    expect(res.errors).toContain("README.md needs a demo with alt text: docs/media/review.gif");
    expect(res.errors).toContain("README.md needs a demo with alt text: docs/media/delegation.gif");
    expect(res.errors).toContain("Missing or untracked demo: docs/media/review.gif");
    expect(res.errors).toContain("README.md needs a demo with alt text: docs/media/host.png");
    expect(res.errors).toContain("README.md links to a missing example: skills/owlgate/examples/missing.md");
    expect(res.errors.some((e) => e.includes("missing showcase watermark"))).toBe(true);
    expect(res.errors.some((e) => e.includes("1600x1000 PNG"))).toBe(true);

    const oversizedCover = Buffer.concat([fakePng(1600, 1000), Buffer.alloc(1_048_576)]);
    const sizeRes = checkDocsConsistency({
      cliCommands: ["init"],
      readmeEn: "# OwlGate\n\n`owlgate init`\n\n<!-- owlgate:showcase-synced 3.3.0 -->\n",
      manifest: { description: "desc", icon: "assets/icon.png", cover: { path: "assets/cover.png", alt: "alt" } },
      iconPng: fakePng(256, 256),
      coverPng: oversizedCover,
    });
    expect(sizeRes.ok).toBe(false);
    expect(sizeRes.errors.some((e) => e.includes("1048576-byte artifact limit"))).toBe(true);
  });

  it("validateOrcaDeclarativeTree (R-21) rejects every Orca 1.4.304 hard refusal and strict warning class", async () => {
    const { validateOrcaDeclarativeTree } = await import("../plugin/helpers/orca-layout-validator.js");
    const el = (type: string, props: Record<string, unknown> = {}, children?: unknown, key?: string) => ({
      type,
      ...(key !== undefined ? { key } : {}),
      props: children !== undefined ? { ...props, children } : props,
    });

    const badButton = validateOrcaDeclarativeTree(
      el("Button", { onPress: () => {} }, el("Stack", {}, el("Text", {}, "bad"))),
    );
    expect(badButton.ok).toBe(false);
    expect(badButton.issues.some((i) => i.severity === "refusal" && i.message.includes("Button accepts only text"))).toBe(true);

    const leafWithEl = validateOrcaDeclarativeTree(el("Separator", {}, el("Text", {}, "nope")));
    expect(leafWithEl.ok).toBe(false);
    expect(leafWithEl.issues.some((i) => i.severity === "refusal" && i.message.includes("Separator does not accept children"))).toBe(true);

    const leafWithText = validateOrcaDeclarativeTree(el("Switch", { label: "Toggle" }, "stray"));
    expect(leafWithText.ok).toBe(false);
    expect(leafWithText.issues.some((i) => i.severity === "refusal" && i.message.includes("Switch does not accept text"))).toBe(true);

    const orphanListItem = validateOrcaDeclarativeTree(el("Stack", {}, el("ListItem", { title: "Orphan" })));
    expect(orphanListItem.ok).toBe(false);
    expect(orphanListItem.issues.some((i) => i.severity === "refusal" && i.message.includes("ListItem must be a direct child of List"))).toBe(true);

    const badListChild = validateOrcaDeclarativeTree(el("List", { label: "items" }, el("Text", {}, "not an item")));
    expect(badListChild.ok).toBe(false);
    expect(badListChild.issues.some((i) => i.severity === "refusal" && i.message.includes("List holds only ListItem"))).toBe(true);

    const pressableWithSwitch = validateOrcaDeclarativeTree(
      el("List", { label: "r" }, el("ListItem", { onPress: () => {} }, el("Stack", {}, el("Switch", { label: "On" })))),
    );
    expect(pressableWithSwitch.ok).toBe(false);
    expect(pressableWithSwitch.issues.some((i) => i.severity === "refusal" && i.message.includes("a ListItem with onPress cannot contain a Switch"))).toBe(true);

    const pressableWithButton = validateOrcaDeclarativeTree(
      el("List", { label: "r" }, el("ListItem", { onPress: () => {} }, el("Button", {}, "Click"))),
    );
    expect(pressableWithButton.ok).toBe(false);
    expect(pressableWithButton.issues.some((i) => i.severity === "refusal" && i.message.includes("a ListItem with onPress cannot contain a Button"))).toBe(true);

    const htmlDiv = validateOrcaDeclarativeTree(el("Stack", {}, el("div", {}, "html")));
    expect(htmlDiv.ok).toBe(false);
    expect(htmlDiv.issues.some((i) => i.severity === "refusal" && i.code === "invalid-component-name")).toBe(true);

    const bareTextRoot = validateOrcaDeclarativeTree("bare string");
    expect(bareTextRoot.ok).toBe(false);
    expect(bareTextRoot.issues.some((i) => i.severity === "refusal" && i.code === "root-text")).toBe(true);

    const unknownComp = validateOrcaDeclarativeTree(el("Stack", {}, el("FancyWidget", {})));
    expect(unknownComp.ok).toBe(false);
    expect(unknownComp.issues.some((i) => i.severity === "warning" && i.code === "unknown-component")).toBe(true);

    const unknownProp = validateOrcaDeclarativeTree(el("Button", { bogusProp: true }, "Click"));
    expect(unknownProp.ok).toBe(false);
    expect(unknownProp.issues.some((i) => i.code === "unknown-prop")).toBe(true);

    const badAlign = validateOrcaDeclarativeTree(el("Row", { align: "baseline" }, el("Text", {}, "ok")));
    expect(badAlign.ok).toBe(false);
    expect(badAlign.issues.some((i) => i.code === "invalid-prop")).toBe(true);

    const missingLabel = validateOrcaDeclarativeTree(el("Switch", {}));
    expect(missingLabel.ok).toBe(false);
    expect(missingLabel.issues.some((i) => i.code === "missing-required-prop" && i.message.includes("label"))).toBe(true);

    const badIcon = validateOrcaDeclarativeTree(el("IconButton", { icon: "not-in-orca-catalog", label: "Help" }));
    expect(badIcon.ok).toBe(false);
    expect(badIcon.issues.some((i) => i.code === "unknown-icon")).toBe(true);

    const rawHex = validateOrcaDeclarativeTree(el("Badge", { tone: "#ff0000" }, "err"));
    expect(rawHex.ok).toBe(false);
    expect(rawHex.issues.some((i) => i.code === "raw-css-color")).toBe(true);

    const rawRgb = validateOrcaDeclarativeTree(el("Box", { background: "rgb(255, 0, 0)" }));
    expect(rawRgb.ok).toBe(false);
    expect(rawRgb.issues.some((i) => i.code === "raw-css-color")).toBe(true);

    const safeCodeAndText = validateOrcaDeclarativeTree(
      el("Stack", {}, [
        el("CodeView", { code: "const accent = '#ff0000'; // rgb(1, 2, 3)" }),
        el("Text", {}, "Issue #123 · rev-001#3 · #ff0000 in log"),
      ]),
    );
    expect(safeCodeAndText.ok).toBe(true);

    const nanChild = validateOrcaDeclarativeTree(el("Text", {}, Number.NaN));
    expect(nanChild.ok).toBe(false);
    expect(nanChild.issues.some((i) => i.severity === "refusal" && i.code === "non-finite-number")).toBe(true);

    const nanRelativeTime = validateOrcaDeclarativeTree(el("RelativeTime", { at: Number.NaN }));
    expect(nanRelativeTime.ok).toBe(false);
    expect(nanRelativeTime.issues.some((i) => i.severity === "refusal" && i.code === "non-finite-prop")).toBe(true);

    const dupKeys = validateOrcaDeclarativeTree(
      el("Stack", {}, [el("Text", {}, "a", "dup"), el("Text", {}, "b", "dup")]),
    );
    expect(dupKeys.ok).toBe(false);
    expect(dupKeys.issues.some((i) => i.severity === "refusal" && i.code === "duplicate-key")).toBe(true);
  });

  it("auditDesignSystemInvariants (R-22) rejects contrast, semantic-tone, EN-CJK, interpolation, and duplicate-header violations", async () => {
    const { auditDesignSystemInvariants } = await import("../plugin/helpers/orca-layout-validator.js");
    const el = (type: string, props: Record<string, unknown> = {}, children?: unknown) => ({
      type,
      props: children !== undefined ? { ...props, children } : props,
    });

    const flatTab = auditDesignSystemInvariants(
      el("Box", { background: "muted" }, el("Button", { variant: "solid", tone: "neutral" }, "Worktree")),
    );
    expect(flatTab.ok).toBe(false);
    expect(flatTab.issues.some((i) => i.code === "contrast-muted-solid-neutral")).toBe(true);

    const flatBadge = auditDesignSystemInvariants(
      el("List", {}, el("ListItem", { current: true }, el("Badge", { tone: "neutral" }, "R3 Running"))),
    );
    expect(flatBadge.ok).toBe(false);
    expect(flatBadge.issues.some((i) => i.code === "contrast-muted-neutral-badge")).toBe(true);

    const badStatus = auditDesignSystemInvariants(
      el("Stack", {}, [
        el("Text", { tone: "accent" }, "Running"),
        el("Text", { tone: "danger" }, "拦截"),
      ]),
    );
    expect(badStatus.ok).toBe(false);
    expect(badStatus.issues.filter((i) => i.code === "semantic-status-tone").length).toBe(2);

    const tooManyDanger = auditDesignSystemInvariants(
      el("Stack", {}, [
        el("Badge", { tone: "danger" }, "A"),
        el("Badge", { tone: "danger" }, "B"),
        el("Badge", { tone: "danger" }, "C"),
        el("Badge", { tone: "danger" }, "D"),
      ]),
    );
    expect(tooManyDanger.ok).toBe(false);
    expect(tooManyDanger.issues.some((i) => i.code === "semantic-danger-budget")).toBe(true);

    const cjkLeak = auditDesignSystemInvariants(
      el("Text", {}, "Rule #2 · src/** 有改动 · Codex"),
      { locale: "en" },
    );
    expect(cjkLeak.ok).toBe(false);
    expect(cjkLeak.issues.some((i) => i.code === "locale-en-cjk-leak")).toBe(true);

    const interpLeak = auditDesignSystemInvariants(
      el("Stack", {}, [
        el("Text", {}, "Hello {name}"),
        el("Text", {}, "Tokens: NaN"),
        el("Text", {}, "timeline_empty_title"),
      ]),
    );
    expect(interpLeak.ok).toBe(false);
    expect(interpLeak.issues.filter((i) => i.code === "text-interpolation-leak").length).toBe(3);

    const dupHeader = auditDesignSystemInvariants(
      el("Row", {}, [
        el("Box", {}, el("Text", { weight: "semibold" }, "rorqual")),
        el("Box", {}, el("Text", { muted: true }, "rorqual")),
      ]),
    );
    expect(dupHeader.ok).toBe(false);
    expect(dupHeader.issues.some((i) => i.code === "header-duplicate-label")).toBe(true);
  });
});
