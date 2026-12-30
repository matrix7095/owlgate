import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runSchemaCompatCheck } from "../../tools/check-schema-compat.js";
import { createGitRepoTemplate, type GitRepoTemplate } from "../helpers/git-template.js";

const root = resolve(import.meta.dirname, "../..");
const cli = join(root, "node_modules/@changesets/cli/bin.js");
const schema = "contracts/schemas/sample.schema.json";
const entry = ".changeset/change.md";
const patch = '"owlgate": patch';
const major = '"owlgate": major';
const example = 'Example:\n\n```yaml\n"owlgate": major\n```';

describe("R-09 major release coverage", () => {
  const baseRef = process.env["OWLGATE_SCHEMA_BASE_REF"];
  let repo: GitRepoTemplate;

  beforeEach(() => {
    repo = createGitRepoTemplate({ files: {
      "package.json": JSON.stringify({ name: "owlgate", version: "6.0.9" }),
      ".changeset/config.json": readFileSync(join(root, ".changeset/config.json"), "utf8"),
      [schema]: JSON.stringify({ enum: ["online", "resting"] }),
    } });
    process.env["OWLGATE_SCHEMA_BASE_REF"] = repo.headSha!;
  });

  afterEach(() => {
    if (baseRef === undefined) delete process.env["OWLGATE_SCHEMA_BASE_REF"];
    else process.env["OWLGATE_SCHEMA_BASE_REF"] = baseRef;
    repo.cleanup();
  });

  function removeEnumValue() {
    writeFileSync(join(repo.dir, schema), JSON.stringify({ enum: ["online"] }));
  }

  it.each([
    ["ordinary patch", patch, "Fix.", "patch", "6.0.10"],
    ["patch with a YAML example", patch, example, "patch", "6.0.10"],
    ["major", major, "Breaking.", "major", "7.0.0"],
    ["indented major", `  ${major}`, "Breaking.", "major", "7.0.0"],
  ])("agrees with the Changesets plan for %s", (_label, header, body, type, newVersion) => {
    removeEnumValue();
    writeFileSync(join(repo.dir, entry), `---\n${header}\n---\n\n${body}\n`);
    execFileSync(process.execPath, [cli, "status", "--output", "plan.json"], { cwd: repo.dir });
    const plan = JSON.parse(readFileSync(join(repo.dir, "plan.json"), "utf8"));
    expect(plan.releases).toMatchObject([{ name: "owlgate", type, newVersion }]);

    const check = runSchemaCompatCheck(repo.dir);
    if (type === "major") {
      expect(check).toMatchObject({
        ok: true, summary: expect.stringContaining("covered by major changeset"),
      });
    } else {
      expect(check).toMatchObject({
        ok: false, errors: [expect.stringContaining('enum value "resting" removed')],
      });
    }
  });

  it("accepts a patch when the schema is unchanged", () => {
    writeFileSync(join(repo.dir, entry), `---\n${patch}\n---\n\nFix.\n`);
    expect(runSchemaCompatCheck(repo.dir)).toMatchObject({
      ok: true, summary: expect.stringContaining("backward-compatible"),
    });
  });

  it("requires a valid major for owlgate and keeps looking past malformed entries", () => {
    removeEnumValue();
    writeFileSync(join(repo.dir, entry), `---\n${major}\n`);
    const other = join(repo.dir, ".changeset/other.md");
    writeFileSync(other, `---\n${patch}\n"another-package": major\n---\n\nMixed.\n`);
    expect(runSchemaCompatCheck(repo.dir).ok).toBe(false);
    writeFileSync(other, `---\n${major}\n---\n\nBreaking.\n`);
    expect(runSchemaCompatCheck(repo.dir).ok).toBe(true);
  });

  it("uses the release tag after the changeset has been consumed", () => {
    delete process.env["OWLGATE_SCHEMA_BASE_REF"];
    execFileSync("git", ["tag", "v6.0.9"], { cwd: repo.dir });
    removeEnumValue();
    const pkg = join(repo.dir, "package.json");
    writeFileSync(pkg, JSON.stringify({ name: "owlgate", version: "6.0.10" }));
    expect(runSchemaCompatCheck(repo.dir)).toMatchObject({
      ok: false, summary: expect.stringContaining("against v6.0.9"),
    });
    writeFileSync(pkg, JSON.stringify({ name: "owlgate", version: "7.0.0" }));
    expect(runSchemaCompatCheck(repo.dir)).toMatchObject({
      ok: true, summary: expect.stringContaining("consumed major version bump (v6.0.9 -> 7.0.0)"),
    });
  });
});
