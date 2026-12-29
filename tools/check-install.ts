import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPluginZeroNodeModulesDeps } from "./check-plugin-deps.js";

const root = resolve(import.meta.dirname, "..");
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

export function installPackage(prefix: string, source: string): void {
  npm(["install", "--ignore-scripts", "--no-fund", "--no-audit", "--no-package-lock", "--prefix", prefix, source]);
}

export function checkInstalledCommand(prefix: string, expectedVersion: string): void {
  const options = { cwd: prefix, encoding: "utf8", stdio: "pipe" } as const;
  const args = ["version", "--json"];
  const output = process.platform === "win32"
    ? execFileSync("cmd.exe", ["/d", "/c", ".\\node_modules\\.bin\\owlgate.cmd", ...args], options)
    : execFileSync("./node_modules/.bin/owlgate", args, options);
  assert.equal(JSON.parse(output).data.version, expectedVersion);
}

function checkInstall(temp: string): void {
  const source = join(temp, "source.tar.gz");
  execFileSync("git", ["archive", "--format=tar.gz", "--prefix=package/", "-o", source, "HEAD"], { cwd: root });
  const [packed] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", temp]));
  for (const [kind, archive] of [["archive", source], ["npm", join(temp, packed.filename)]] as const) {
    const prefix = join(temp, kind);
    installPackage(prefix, archive);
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
    checkInstalledCommand(prefix, pkg.version);
    console.log(`OK: ${kind} ${pkg.name}@${pkg.version}, CLI, panel, worker and examples`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const temp = mkdtempSync(join(tmpdir(), "owlgate-install-"));
  try {
    checkInstall(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
