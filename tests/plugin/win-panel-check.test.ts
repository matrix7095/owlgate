import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = process.cwd();
const SCRIPT_PATH = join(REPO_ROOT, "tools/win-panel-check.sh");
const CAN_RUN_BASH = process.platform !== "win32";

function makeFakeSshBin(opts: {
  readonly mode: "forbid" | "ok" | "partial";
  readonly fixtureTar?: string;
}): { readonly binDir: string; readonly callLog: string; readonly downloadDestLog: string } {
  const binDir = mkdtempSync(join(tmpdir(), "owlgate-fake-ssh-"));
  const callLog = join(binDir, "calls.log");
  const downloadDestLog = join(binDir, "download-dest.log");

  const sshScript =
    opts.mode === "forbid"
      ? `#!/usr/bin/env bash
echo "ssh $*" >> "${callLog}"
echo "UNEXPECTED SSH CALL" >&2
exit 99
`
      : `#!/usr/bin/env bash
echo "ssh $*" >> "${callLog}"
# Decode the -EncodedCommand UTF-16LE base64 payload so we can distinguish probe/launch/cleanup
b64=""
prev=""
for arg in "$@"; do
  if [[ "$prev" == "-EncodedCommand" ]]; then
    b64="$arg"
    break
  fi
  # Also handle single combined SSH remote command string
  if [[ "$arg" == *"-EncodedCommand "* ]]; then
    b64="\${arg##*-EncodedCommand }"
    b64="\${b64%% *}"
  fi
  prev="$arg"
done
decoded=""
if [[ -n "$b64" ]]; then
  decoded="$(node -e 'process.stdout.write(Buffer.from(process.argv[1], "base64").toString("utf16le"))' "$b64" 2>/dev/null || true)"
fi
if [[ "$decoded" == *"GetTempPath"* ]]; then
  printf '%s\\r\\n' 'C:\\Users\\Test\\AppData\\Local\\Temp'
  exit 0
fi
if [[ "$decoded" == *"Remove-Item"* ]]; then
  exit 0
fi
if [[ "${opts.mode}" == "ok" ]]; then
  echo "[win-panel-check] SHOTS_STATUS=ok"
  exit 0
fi
echo "[win-panel-check] SHOTS_STATUS=partial"
exit 1
`;

  const scpScript =
    opts.mode === "forbid"
      ? `#!/usr/bin/env bash
echo "scp $*" >> "${callLog}"
echo "UNEXPECTED SCP CALL" >&2
exit 99
`
      : `#!/usr/bin/env bash
echo "scp $*" >> "${callLog}"
args=("$@")
src="\${args[\${#args[@]}-2]}"
dst="\${args[\${#args[@]}-1]}"
if [[ "$src" == *:*/shots.tar.gz ]]; then
  printf '%s' "$dst" > "${downloadDestLog}"
  cp "${opts.fixtureTar ?? ""}" "$dst"
  exit 0
fi
exit 0
`;

  const sshPath = join(binDir, "ssh");
  const scpPath = join(binDir, "scp");
  writeFileSync(sshPath, sshScript, "utf8");
  writeFileSync(scpPath, scpScript, "utf8");
  chmodSync(sshPath, 0o755);
  chmodSync(scpPath, 0o755);
  return { binDir, callLog, downloadDestLog };
}

function makeFixtureTarball(files: Record<string, string>): { readonly dir: string; readonly tarPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "owlgate-shots-fixture-"));
  const srcDir = join(dir, "src");
  mkdirSync(srcDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(srcDir, name), content, "utf8");
  }
  const tarPath = join(dir, "fixture-shots.tar.gz");
  execFileSync("tar", ["-czf", tarPath, "-C", srcDir, "."]);
  return { dir, tarPath };
}

describe.skipIf(!CAN_RUN_BASH)("tools/win-panel-check.sh --out preservation and transfer safety", () => {
  it("refuses a non-empty --out directory before transfer via shell entrypoint and npm alias, preserving existing files", () => {
    const outDir = mkdtempSync(join(tmpdir(), "owlgate-existing-out-"));
    const fake = makeFakeSshBin({ mode: "forbid" });
    try {
      const origLog = "previous run log\n";
      const origPng = "PNG-ORIGINAL-BYTES";
      const origTar = "UNRELATED-USER-ARCHIVE-BYTES";
      writeFileSync(join(outDir, "run.log"), origLog, "utf8");
      writeFileSync(join(outDir, "settings_policy-dark-360.png"), origPng, "utf8");
      writeFileSync(join(outDir, "shots.tar.gz"), origTar, "utf8");

      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };

      const direct = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(direct.status).toBe(2);
      expect(direct.stderr).toMatch(/--out directory is not empty/);
      expect(existsSync(fake.callLog)).toBe(false);
      expect(readFileSync(join(outDir, "run.log"), "utf8")).toBe(origLog);
      expect(readFileSync(join(outDir, "settings_policy-dark-360.png"), "utf8")).toBe(origPng);
      expect(readFileSync(join(outDir, "shots.tar.gz"), "utf8")).toBe(origTar);

      const viaNpm = spawnSync(
        "npm",
        ["run", "--silent", "plugin:check:win", "--", "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(viaNpm.status).not.toBe(0);
      expect(viaNpm.stderr).toMatch(/--out directory is not empty/);
      expect(existsSync(fake.callLog)).toBe(false);
      expect(readFileSync(join(outDir, "run.log"), "utf8")).toBe(origLog);
      expect(readFileSync(join(outDir, "settings_policy-dark-360.png"), "utf8")).toBe(origPng);
      expect(readFileSync(join(outDir, "shots.tar.gz"), "utf8")).toBe(origTar);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });

  it("extracts a successful capture into a fresh --out destination using a private temporary archive", () => {
    const parent = mkdtempSync(join(tmpdir(), "owlgate-fresh-out-"));
    const outDir = join(parent, "shots-run-1");
    const fixture = makeFixtureTarball({
      "settings_policy-dark-360.png": "FRESH-PNG-DATA",
      "run.log": "mode: scenario | windows minimized: 1\nsettings_policy dark 360 -> ok\nrestored\n",
    });
    const fake = makeFakeSshBin({ mode: "ok", fixtureTar: fixture.tarPath });
    try {
      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
      const res = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(res.status, res.stderr).toBe(0);
      expect(readFileSync(join(outDir, "settings_policy-dark-360.png"), "utf8")).toBe("FRESH-PNG-DATA");
      expect(readFileSync(join(outDir, "run.log"), "utf8")).toContain("settings_policy dark 360 -> ok");
      expect(existsSync(join(outDir, "shots.tar.gz"))).toBe(false);

      const downloadedTo = resolve(readFileSync(fake.downloadDestLog, "utf8").trim());
      expect(downloadedTo.startsWith(resolve(outDir))).toBe(false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(fixture.dir, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });

  it("recovers run.log on partial capture even when SSH collapses exit code 42 to 1", () => {
    const parent = mkdtempSync(join(tmpdir(), "owlgate-partial-out-"));
    const outDir = join(parent, "shots-partial");
    const fixture = makeFixtureTarball({
      "run.log": "mode: scenario | windows minimized: 0\nsettings_policy dark 360 -> missing\nrestored\n",
    });
    const fake = makeFakeSshBin({ mode: "partial", fixtureTar: fixture.tarPath });
    try {
      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
      const res = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(res.status).toBe(1);
      expect(readFileSync(join(outDir, "run.log"), "utf8")).toContain("-> missing");
      expect(res.stderr).toContain("-> missing");
      expect(existsSync(join(outDir, "shots.tar.gz"))).toBe(false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(fixture.dir, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });
});
