import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkInstalledCommand, installPackage } from "../../tools/check-install.js";

const launcher = readFileSync(join(import.meta.dirname, "../../bin/owlgate.mjs"), "utf8");
const version = "1.2.3";

describe("npm-generated owlgate command", () => {
  let temp: string;
  beforeEach(() => { temp = mkdtempSync(join(tmpdir(), "owlgate install-")); });
  afterEach(() => { rmSync(temp, { recursive: true, force: true }); });

  function install(command: string, script: string): string {
    const source = join(temp, "source");
    const prefix = join(temp, "prefix");
    mkdirSync(join(source, "bin"), { recursive: true });
    writeFileSync(join(source, "package.json"), JSON.stringify({
      name: "owlgate", version, bin: { [command]: "./bin/owlgate.mjs" },
    }));
    writeFileSync(join(source, "bin/owlgate.mjs"), script, { mode: 0o755 });
    installPackage(prefix, source);
    const file = join(prefix, "node_modules/owlgate/bin/owlgate.mjs");
    const direct = execFileSync(process.execPath, [file, "version", "--json"], { encoding: "utf8" });
    expect(JSON.parse(direct).data.version).toBe(version);
    return prefix;
  }

  it("checks the version from the local command in a prefix with spaces", () => {
    const prefix = install("owlgate", launcher);
    checkInstalledCommand(prefix, version);
    expect(() => checkInstalledCommand(prefix, "1.2.4")).toThrow();
  });

  it("rejects a renamed bin key even when the launcher works", () => {
    const prefix = install("othergate", launcher);
    expect(() => checkInstalledCommand(prefix, version)).toThrow();
  });

  it.skipIf(process.platform === "win32")("rejects a launcher without its shebang", () => {
    const prefix = install("owlgate", launcher.replace(/^#![^\n]*\n/, ""));
    expect(() => checkInstalledCommand(prefix, version)).toThrow();
  });
});
