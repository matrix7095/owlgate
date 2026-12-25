import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { checkPluginZeroNodeModulesDeps } from "./check-plugin-deps.js";

const root = resolve(import.meta.dirname, "..");
const temp = mkdtempSync(join(tmpdir(), "owlgate-install-"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const npm = (args: string[]) => process.platform === "win32"
  ? execFileSync(process.execPath, [join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), ...args], { cwd: root, encoding: "utf8" })
  : execFileSync("npm", args, {
  cwd: root, encoding: "utf8",
});
const required = [
  "policy/default.yaml", "policy/l2-rules.yaml", "prompts/oracle-plan.md", "prompts/reviewer.md",
  "skills/project-improve/SKILL.md",
  "skills/owlgate/SKILL.md", "skills/owlgate/examples/plan.md", "skills/owlgate/examples/options.yaml",
  "skills/owlgate/examples/rubrics/api-compatibility.md", "skills/owlgate/examples/rubrics/editor-save.md",
  "README.md", "README.zh-CN.md", "docs/guide/usage.md", "docs/guide/usage.zh-CN.md", "docs/guide/agent-workflow.md", "docs/guide/agent-workflow.zh-CN.md",
  "docs/protocol.md", "docs/media/host.png", "docs/media/host-zh.png", "SECURITY.md",
  "bin/owlgate-worker.bundle.mjs", "bin/owlgate.bundle.mjs", "orca-plugin.json",
];

try {
  const source = join(temp, "source.tar.gz");
  execFileSync("git", ["archive", "--format=tar.gz", "--prefix=package/", "-o", source, "HEAD"], { cwd: root });
  const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", temp]));
  for (const [kind, archive] of [["archive", source], ["npm", join(temp, packed.filename)]] as const) {
    const prefix = join(temp, kind);
    npm(["install", "--ignore-scripts", "--no-fund", "--no-audit", "--no-package-lock", "--prefix", prefix, archive]);
    const installed = join(prefix, "node_modules", pkg.name);
    for (const file of required) assert.deepEqual(readFileSync(join(installed, file)), readFileSync(join(root, file)), file);
    assert.equal(existsSync(join(installed, "dist/owlgate.mjs")), false, "dist must not shadow the shipped CLI");
    const manifest = JSON.parse(readFileSync(join(installed, "orca-plugin.json"), "utf8"));
    assert.equal(manifest.version, pkg.version);
    const graph = checkPluginZeroNodeModulesDeps(installed);
    assert.deepEqual(graph.violations, []);
    const cli = (file: string, command: string) => JSON.parse(execFileSync(process.execPath,
      [join(installed, "bin", file), command, "--json"], { cwd: prefix, encoding: "utf8" }));
    assert.equal(cli("owlgate.bundle.mjs", "version").data.version, pkg.version);
    assert.equal(cli("owlgate.mjs", "version").data.version, pkg.version);
    assert.ok(cli("owlgate.mjs", "--help").data.commands.review);
    console.log(`OK: ${kind} ${pkg.name}@${pkg.version}, CLI, panel, worker and examples`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
