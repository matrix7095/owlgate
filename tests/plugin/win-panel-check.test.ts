import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PANEL_PARTS, resolveChangedPanelTargets } from "../../tools/resolve-changed-panel-views.mjs";
import { validatePanelShotPng } from "../../tools/validate-panel-shot.mjs";

const REPO_ROOT = process.cwd();
const SCRIPT_PATH = join(REPO_ROOT, "tools/win-panel-check.sh");
const CAN_RUN_BASH = process.platform !== "win32";

function makeFakeSshBin(opts: {
  readonly mode: "forbid" | "ok" | "partial";
  readonly fixtureTar?: string;
  readonly raceCreateFiles?: { readonly dir: string; readonly files: Record<string, string> };
}): { readonly binDir: string; readonly callLog: string; readonly downloadDestLog: string; readonly launchLog: string } {
  const binDir = mkdtempSync(join(tmpdir(), "owlgate-fake-ssh-"));
  const callLog = join(binDir, "calls.log");
  const downloadDestLog = join(binDir, "download-dest.log");
  const launchLog = join(binDir, "launch.log");
  const raceScript = opts.raceCreateFiles
    ? `node -e '
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = process.argv[1];
  const files = JSON.parse(process.argv[2]);
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, v] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, k), v, "utf8");
  }
' ${JSON.stringify(opts.raceCreateFiles.dir)} ${JSON.stringify(JSON.stringify(opts.raceCreateFiles.files))}`
    : "";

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
  decoded="$(printf '%s' "$b64" | base64 -d 2>/dev/null | tr -d '\\0' || true)"
fi
if [[ "$decoded" == *"GetTempPath"* ]]; then
  printf '%s\\r\\n' 'C:\\Users\\Test\\AppData\\Local\\Temp'
  exit 0
fi
if [[ "$decoded" == *"Remove-Item"* ]]; then
  exit 0
fi
printf '%s\\n' "$decoded" >> "${launchLog}"
${raceScript}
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
  return { binDir, callLog, downloadDestLog, launchLog };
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
  it("refuses a non-empty --out directory before transfer via shell entrypoint and pnpm alias, preserving existing files", () => {
    const outDir = mkdtempSync(join(tmpdir(), "owlgate-existing-out-"));
    const fake = makeFakeSshBin({ mode: "forbid" });
    try {
      const origLog = "previous run log\n";
      const origPng = "PNG-ORIGINAL-BYTES";
      const origTar = "UNRELATED-USER-ARCHIVE-BYTES";
      writeFileSync(join(outDir, "run.log"), origLog, "utf8");
      writeFileSync(join(outDir, "settings_policy-dark-360.png"), origPng, "utf8");
      writeFileSync(join(outDir, "shots.tar.gz"), origTar, "utf8");

      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };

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

      const viaPnpm = spawnSync(
        "pnpm",
        ["run", "--silent", "plugin:check:win", "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(viaPnpm.status).not.toBe(0);
      expect(viaPnpm.stderr).toMatch(/--out directory is not empty/);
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
      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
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
      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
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

  it("refuses a symlinked non-empty --out directory before transfer via shell entrypoint and pnpm alias", () => {
    const parent = mkdtempSync(join(tmpdir(), "owlgate-symlink-out-"));
    const targetDir = join(parent, "real-out");
    const linkDir = join(parent, "out-link");
    mkdirSync(targetDir, { recursive: true });
    symlinkSync(targetDir, linkDir);
    const fake = makeFakeSshBin({ mode: "forbid" });
    try {
      const origLog = "symlinked prior run log\n";
      const origPng = "SYMLINKED-ORIGINAL-PNG";
      const origTar = "SYMLINKED-ORIGINAL-ARCHIVE";
      writeFileSync(join(targetDir, "run.log"), origLog, "utf8");
      writeFileSync(join(targetDir, "settings_policy-dark-360.png"), origPng, "utf8");
      writeFileSync(join(targetDir, "shots.tar.gz"), origTar, "utf8");

      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };

      const direct = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", linkDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(direct.status).toBe(2);
      expect(direct.stderr).toMatch(/--out directory is not empty/);
      expect(existsSync(fake.callLog)).toBe(false);
      expect(readFileSync(join(targetDir, "run.log"), "utf8")).toBe(origLog);
      expect(readFileSync(join(targetDir, "settings_policy-dark-360.png"), "utf8")).toBe(origPng);
      expect(readFileSync(join(targetDir, "shots.tar.gz"), "utf8")).toBe(origTar);

      const viaPnpm = spawnSync(
        "pnpm",
        ["run", "--silent", "plugin:check:win", "--shots", "--views", "settings_policy", "--out", linkDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(viaPnpm.status).not.toBe(0);
      expect(viaPnpm.stderr).toMatch(/--out directory is not empty/);
      expect(existsSync(fake.callLog)).toBe(false);
      expect(readFileSync(join(targetDir, "run.log"), "utf8")).toBe(origLog);
      expect(readFileSync(join(targetDir, "settings_policy-dark-360.png"), "utf8")).toBe(origPng);
      expect(readFileSync(join(targetDir, "shots.tar.gz"), "utf8")).toBe(origTar);
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });

  it("extracts a successful capture through a symlinked empty --out directory", () => {
    const parent = mkdtempSync(join(tmpdir(), "owlgate-symlink-empty-"));
    const targetDir = join(parent, "empty-real");
    const linkDir = join(parent, "empty-link");
    mkdirSync(targetDir, { recursive: true });
    symlinkSync(targetDir, linkDir);
    const fixture = makeFixtureTarball({
      "settings_policy-dark-360.png": "SYMLINK-FRESH-PNG",
      "run.log": "mode: scenario | windows minimized: 1\nsettings_policy dark 360 -> ok\nrestored\n",
    });
    const fake = makeFakeSshBin({ mode: "ok", fixtureTar: fixture.tarPath });
    try {
      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
      const res = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", linkDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(res.status, res.stderr).toBe(0);
      expect(readFileSync(join(targetDir, "settings_policy-dark-360.png"), "utf8")).toBe("SYMLINK-FRESH-PNG");
      expect(readFileSync(join(targetDir, "run.log"), "utf8")).toContain("-> ok");
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(fixture.dir, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });

  it.each(["ok", "partial"] as const)(
    "preserves matching files created after preflight during a %s download without overwriting",
    (mode) => {
      const outDir = mkdtempSync(join(tmpdir(), `owlgate-toctou-${mode}-`));
      const fixture = makeFixtureTarball({
        "settings_policy-dark-360.png": "REMOTE-OVERWRITE-PNG",
        "run.log": "remote run log\n",
      });
      const racedPng = "CONCURRENT-WINNER-PNG";
      const racedLog = "concurrent winner log\n";
      const fake = makeFakeSshBin({
        mode,
        fixtureTar: fixture.tarPath,
        raceCreateFiles: {
          dir: outDir,
          files: {
            "settings_policy-dark-360.png": racedPng,
            "run.log": racedLog,
          },
        },
      });
      try {
        const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
        const res = spawnSync(
          "bash",
          [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", outDir],
          { cwd: REPO_ROOT, env, encoding: "utf8" },
        );
        expect(res.status).toBe(2);
        expect(res.stderr).toMatch(/became non-empty after preflight|Refusing to overwrite/);
        expect(readFileSync(join(outDir, "settings_policy-dark-360.png"), "utf8")).toBe(racedPng);
        expect(readFileSync(join(outDir, "run.log"), "utf8")).toBe(racedLog);
        expect(existsSync(join(outDir, "shots.tar.gz"))).toBe(false);
      } finally {
        rmSync(outDir, { recursive: true, force: true });
        rmSync(fixture.dir, { recursive: true, force: true });
        rmSync(fake.binDir, { recursive: true, force: true });
      }
    },
  );

  it("excludes SSH helpers in session 0 before testing whether the shell shares the desktop", () => {
    const script = readFileSync(SCRIPT_PATH, "utf8");
    const candidates = script.split("\n").find((line) => line.includes("$orcaSessions = @("));
    expect(candidates).toContain("Where-Object { $_.SessionId -gt 0 } | Select-Object -ExpandProperty SessionId");
    const check = script.indexOf("$orcaSessions -contains $mySession");
    expect(check).toBeGreaterThan(script.indexOf(candidates!));
    expect(script.indexOf("Dispatching panel-shots.ps1 into Orca desktop session")).toBeGreaterThan(check);
  });

  it("recovers run.log on invalid-frame partial capture and includes timeline_worktree_empty_en in EN defaults", () => {
    const scriptText = readFileSync(SCRIPT_PATH, "utf8");
    expect(scriptText).toContain("timeline_worktree_empty_en");

    const parent = mkdtempSync(join(tmpdir(), "owlgate-invalid-out-"));
    const outDir = join(parent, "shots-invalid");
    const fixture = makeFixtureTarball({
      "settings_policy-dark-360.png": "BAD-FRAME",
      "run.log": "mode: scenario | windows minimized: 1\nsettings_policy dark 360 -> invalid (corner_mismatch; attempts 4) {\"ok\":true}\nrestored\n",
    });
    const fake = makeFakeSshBin({ mode: "partial", fixtureTar: fixture.tarPath });
    try {
      const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
      const res = spawnSync(
        "bash",
        [SCRIPT_PATH, "--shots", "--views", "settings_policy", "--out", outDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(res.status).toBe(1);
      expect(readFileSync(join(outDir, "run.log"), "utf8")).toContain("-> invalid");
      expect(res.stderr).toContain("-> invalid");
    } finally {
      rmSync(parent, { recursive: true, force: true });
      rmSync(fixture.dir, { recursive: true, force: true });
      rmSync(fake.binDir, { recursive: true, force: true });
    }
  });
});

function buildSolidPng(
  width: number,
  height: number,
  fill: readonly [number, number, number],
  overridePixel?: { readonly x: number; readonly y: number; readonly rgb: readonly [number, number, number] },
): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const rgb = overridePixel && overridePixel.x === x && overridePixel.y === y ? overridePixel.rgb : fill;
      const off = y * (stride + 1) + 1 + x * 3;
      raw[off] = rgb[0];
      raw[off + 1] = rgb[1];
      raw[off + 2] = rgb[2];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("tools/validate-panel-shot.mjs frame validator", () => {
  it("accepts clean dark/light panel PNGs at exact width and rejects width mismatches (480 at 360 & 360 at 480), wrong theme, and border bleed", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-png-validator-"));
    try {
      const dark360 = join(dir, "dark-360.png");
      const dark480 = join(dir, "dark-480.png");
      const light360 = join(dir, "light-360.png");
      const light480 = join(dir, "light-480.png");
      const bleed = join(dir, "bleed.png");
      writeFileSync(dark360, buildSolidPng(360, 200, [23, 23, 23]));
      writeFileSync(dark480, buildSolidPng(480, 200, [23, 23, 23]));
      writeFileSync(light360, buildSolidPng(360, 200, [250, 250, 250]));
      writeFileSync(light480, buildSolidPng(480, 200, [250, 250, 250]));
      writeFileSync(bleed, buildSolidPng(480, 200, [23, 23, 23], { x: 400, y: 2, rgb: [10, 14, 20] }));

      expect(validatePanelShotPng(dark360, "dark", 360).ok).toBe(true);
      expect(validatePanelShotPng(dark480, "dark", 480).ok).toBe(true);
      expect(validatePanelShotPng(light360, "light", 360).ok).toBe(true);
      expect(validatePanelShotPng(light480, "light", 480).ok).toBe(true);

      expect(validatePanelShotPng(dark480, "dark", 360)).toMatchObject({ ok: false, reason: "width_mismatch(480!=360)" });
      expect(validatePanelShotPng(dark360, "dark", 480)).toMatchObject({ ok: false, reason: "width_mismatch(360!=480)" });
      const cliMismatch = spawnSync(
        process.execPath,
        [join(REPO_ROOT, "tools/validate-panel-shot.mjs"), dark480, "dark", "360"],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      expect(cliMismatch.status).toBe(1);
      expect(JSON.parse(cliMismatch.stdout)).toMatchObject({ ok: false, reason: "width_mismatch(480!=360)", width: 480 });

      expect(validatePanelShotPng(dark360, "light", 360)).toMatchObject({ ok: false, reason: expect.stringContaining("light_canvas_too_dark") });
      expect(validatePanelShotPng(light360, "dark", 360)).toMatchObject({ ok: false, reason: expect.stringContaining("dark_canvas_too_bright") });
      expect(validatePanelShotPng(bleed, "dark", 480)).toMatchObject({ ok: false, reason: expect.stringContaining("top_edge_nonuniform") });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform !== "win32")("tools/panel-shots.ps1 standalone Windows validation without node on PATH", () => {
  it("accepts a valid capture and rejects wrong-width, bad-border, and duplicate frames when node is absent from PATH", () => {
    const tmp = mkdtempSync(join(tmpdir(), "owlgate-ps-shots-"));
    const binDir = join(tmp, "bin");
    const fixturesDir = join(tmp, "fixtures");
    const outValid = join(tmp, "out-valid");
    const outBad = join(tmp, "out-bad");
    const outMismatch = join(tmp, "out-mismatch");
    const outDup = join(tmp, "out-dup");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(fixturesDir, { recursive: true });

    try {
      const valid360 = join(fixturesDir, "valid-360.png");
      const valid480 = join(fixturesDir, "valid-480.png");
      const bleed360 = join(fixturesDir, "bleed-360.png");
      writeFileSync(valid360, buildSolidPng(360, 120, [23, 23, 23]));
      writeFileSync(valid480, buildSolidPng(480, 120, [23, 23, 23]));
      writeFileSync(bleed360, buildSolidPng(360, 120, [23, 23, 23], { x: 100, y: 2, rgb: [10, 14, 20] }));

      const orcaCmd = join(binDir, "orca.cmd");
      writeFileSync(
        orcaCmd,
        [
          "@echo off",
          "setlocal enabledelayedexpansion",
          'set "OUTFILE="',
          'set "WIDTH=360"',
          'set "THEME=dark"',
          ":parse",
          'if "%~1"=="" goto done',
          'if "%~1"=="--out" (set "OUTFILE=%~2" & shift & shift & goto parse)',
          'if "%~1"=="--width" (set "WIDTH=%~2" & shift & shift & goto parse)',
          'if "%~1"=="--theme" (set "THEME=%~2" & shift & shift & goto parse)',
          "shift",
          "goto parse",
          ":done",
          'set "JSONPATH=%OUTFILE:\\=\\\\%"',
          'if "%FAKE_ORCA_MODE%"=="valid" (',
          '  if "%WIDTH%"=="480" (copy /y "%FAKE_VALID_480%" "%OUTFILE%" >nul) else (copy /y "%FAKE_VALID_360%" "%OUTFILE%" >nul)',
          ') else if "%FAKE_ORCA_MODE%"=="bleed" (',
          '  copy /y "%FAKE_BLEED_360%" "%OUTFILE%" >nul',
          ') else if "%FAKE_ORCA_MODE%"=="dup" (',
          '  copy /y "%FAKE_VALID_360%" "%OUTFILE%" >nul',
          ') else if "%FAKE_ORCA_MODE%"=="mismatch" (',
          '  copy /y "%FAKE_VALID_480%" "%OUTFILE%" >nul',
          ')',
          'echo {"ok":true,"result":{"path":"%JSONPATH%","width":%WIDTH%,"height":120,"theme":"%THEME%","themeApplied":true,"settled":true,"errors":[]}}',
          "exit /b 0",
        ].join("\r\n"),
        "utf8",
      );

      const sysRoot = process.env["SystemRoot"] ?? "C:\\Windows";
      const cleanPath = [binDir, `${sysRoot}\\System32`, `${sysRoot}\\System32\\WindowsPowerShell\\v1.0`].join(";");
      const psExe = existsSync("C:\\Program Files\\PowerShell\\7\\pwsh.exe")
        ? "C:\\Program Files\\PowerShell\\7\\pwsh.exe"
        : `${sysRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: cleanPath,
        Path: cleanPath,
        FAKE_VALID_360: valid360,
        FAKE_VALID_480: valid480,
        FAKE_BLEED_360: bleed360,
      };
      const script = join(REPO_ROOT, "tools/panel-shots.ps1");

      const runnerPs1 = join(tmp, "run-all.ps1");
      writeFileSync(
        runnerPs1,
        [
          "param([string]$Script, [string]$OutValid, [string]$OutBad, [string]$OutMismatch, [string]$OutDup)",
          "$env:FAKE_ORCA_MODE = 'valid'",
          "$global:LASTEXITCODE = 0",
          "& $Script -Mode scenario -Views timeline_worktree -Themes dark -Widths '360,480' -MaxAttempts 1 -SettleMs 0 -Out $OutValid *>$null",
          "$cValid = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
          "$env:FAKE_ORCA_MODE = 'bleed'",
          "$global:LASTEXITCODE = 0",
          "& $Script -Mode scenario -Views timeline_worktree -Themes dark -Widths '360' -MaxAttempts 1 -SettleMs 0 -Out $OutBad *>$null",
          "$cBleed = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
          "$env:FAKE_ORCA_MODE = 'mismatch'",
          "$global:LASTEXITCODE = 0",
          "& $Script -Mode scenario -Views timeline_worktree -Themes dark -Widths '360' -MaxAttempts 1 -SettleMs 0 -Out $OutMismatch *>$null",
          "$cMismatch = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
          "$env:FAKE_ORCA_MODE = 'dup'",
          "$global:LASTEXITCODE = 0",
          "& $Script -Mode scenario -Views 'timeline_worktree,timeline_project' -Themes dark -Widths '360' -MaxAttempts 1 -SettleMs 0 -Out $OutDup *>$null",
          "$cDup = if ($null -eq $LASTEXITCODE) { 0 } else { [int]$LASTEXITCODE }",
          'Write-Output "RESULTS_CODES=$cValid,$cBleed,$cMismatch,$cDup"',
          "exit 0",
        ].join("\r\n"),
        "utf8",
      );
      const batchRun = spawnSync(
        psExe,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", runnerPs1, "-Script", script, "-OutValid", outValid, "-OutBad", outBad, "-OutMismatch", outMismatch, "-OutDup", outDup],
        { cwd: REPO_ROOT, env: baseEnv, encoding: "utf8" },
      );
      expect(batchRun.status, batchRun.stderr).toBe(0);
      const codesLine = batchRun.stdout.split(/\r?\n/).find((l) => l.startsWith("RESULTS_CODES="));
      expect(codesLine, batchRun.stdout).toBeDefined();
      const [validCode, bleedCode, mismatchCode, dupCode] = codesLine!.slice("RESULTS_CODES=".length).trim().split(",").map(Number);

      expect(validCode).toBe(0);
      const okLog = readFileSync(join(outValid, "run.log"), "utf8");
      expect(okLog).toContain("timeline_worktree dark 360 -> ok");
      expect(okLog).toContain("timeline_worktree dark 480 -> ok");
      expect(okLog).toContain("summary: passed=2/2 first_attempt=2 retried=0 failed=0 flake_rate=0%");

      expect(bleedCode).toBe(42);
      expect(readFileSync(join(outBad, "run.log"), "utf8")).toContain("-> invalid (top_edge_nonuniform");

      expect(mismatchCode).toBe(42);
      expect(readFileSync(join(outMismatch, "run.log"), "utf8")).toContain("-> invalid (width_mismatch(480!=360)");

      expect(dupCode).toBe(42);
      expect(readFileSync(join(outDup, "run.log"), "utf8")).toContain("-> invalid (duplicate_frame_hash");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("tools/resolve-changed-panel-views.mjs selective visual regression mapping", () => {
  it("selects the bilingual delegation countdown for its formatter and skips documentation alone", () => {
    const formatter = ["src/kernel/delegation-time.ts"];
    expect(resolveChangedPanelTargets(formatter)).toMatchObject({
      skip: false,
      fullRebuild: false,
      views: ["delegation_active", "delegation_active_en"],
    });
    expect(resolveChangedPanelTargets(formatter, { locale: "zh-CN" }).views).toEqual(["delegation_active"]);
    expect(resolveChangedPanelTargets(formatter, { locale: "en" }).views).toEqual(["delegation_active_en"]);
    expect(resolveChangedPanelTargets(["docs/guide/maintainer-workflow.md"])).toMatchObject({
      skip: true,
      fullRebuild: false,
      views: [],
    });
  });

  it("keeps expanded details in the selection alongside shared panel changes", () => {
    const step = "src/apps/plugin/panel/timeline/step-detail.tsx";
    const rubric = "src/apps/plugin/panel/settings/rubrics-section.tsx";
    const shared = "src/apps/plugin/panel/ui/surfaces.ts";
    const expanded = ["timeline_step_open", "timeline_step_open_en", "settings_rubric_open", "settings_rubric_open_en"];
    const fallback = resolveChangedPanelTargets([shared]);
    expect(fallback.fullRebuild).toBe(true);
    expect(fallback.views).toHaveLength(22);
    expect(fallback.views.filter((name) => expanded.includes(name))).toEqual([]);
    const mixed = resolveChangedPanelTargets([step, rubric, shared]);
    expect(mixed.fullRebuild).toBe(true);
    expect(mixed.views).toEqual(expect.arrayContaining([...fallback.views, ...expanded]));
  });

  it("maps narrow sub-modules to targeted scenarios, skips non-UI edits, and fails closed on shared plugin files", () => {
    expect(resolveChangedPanelTargets(["docs/guide/foo.md", "src/apps/cli/commands/status-report-cmd.ts"])).toMatchObject({
      skip: true,
      views: [],
    });

    const timelineOnly = resolveChangedPanelTargets(["src/kernel/pipeline/types.ts"]);
    expect(timelineOnly.skip).toBe(false);
    expect(timelineOnly.fullRebuild).toBe(false);
    expect(timelineOnly.views).toEqual([
      "timeline_worktree",
      "timeline_worktree_en",
      "timeline_worktree_empty",
      "timeline_worktree_empty_en",
      "timeline_confirm",
      "timeline_confirm_en",
      "timeline_owner",
      "timeline_owner_en",
      "timeline_unconfirmed",
      "timeline_unconfirmed_en",
      "timeline_question",
      "timeline_question_en",
      "timeline_project",
      "timeline_project_en",
      "timeline_host",
      "timeline_host_en",
    ]);

    for (const file of ["attention.ts", "blockers.ts"]) expect(resolveChangedPanelTargets([`src/kernel/pipeline/${file}`]).views, file).toEqual(timelineOnly.views);

    const timelineViews = [...timelineOnly.views, "delegation_active", "delegation_active_en", "timeline_step_open", "timeline_step_open_en"];
    for (const file of ["view.tsx", "parts.tsx", "host-scope.tsx", "step-list.tsx", "step-detail.tsx", "step-findings.tsx"]) {
      expect(resolveChangedPanelTargets([`src/apps/plugin/panel/timeline/${file}`]).views, file).toEqual(timelineViews);
    }
    expect(resolveChangedPanelTargets(["src/apps/plugin/panel/policy/compensation.ts"]).views).toEqual(["delegation_active", "delegation_active_en"]);

    const rubricsEn = resolveChangedPanelTargets(["src/apps/plugin/panel/policy/rubrics.ts"], { locale: "en" });
    expect(rubricsEn.views).toEqual(["settings_policy_en", "settings_rubric_open_en"]);
    expect(resolveChangedPanelTargets(["src/apps/plugin/panel/settings/rubrics-section.tsx"]).views).toEqual([
      "settings_policy", "settings_policy_en", "settings_policy_dirty", "settings_policy_dirty_en",
      "settings_rubric_open", "settings_rubric_open_en",
    ]);

    for (const [part] of PANEL_PARTS) expect(existsSync(join(REPO_ROOT, part)), part).toBe(true);

    const delegationExpectedAll = [
      "timeline_worktree",
      "timeline_worktree_en",
      "timeline_host",
      "timeline_host_en",
      "delegation_active",
      "delegation_active_en",
      "settings_policy",
      "settings_policy_en",
    ];
    for (const delFile of ["src/apps/plugin/panel/policy/delegation-hints.ts", "src/apps/plugin/panel/delegation-demos.ts"]) {
      const both = resolveChangedPanelTargets([delFile]);
      expect(both.skip, delFile).toBe(false);
      expect(both.fullRebuild, delFile).toBe(false);
      expect(both.views, delFile).toEqual(delegationExpectedAll);

      const zhOnly = resolveChangedPanelTargets([delFile], { locale: "zh-CN" });
      expect(zhOnly.views, `${delFile} zh-CN`).toEqual(["timeline_worktree", "timeline_host", "delegation_active", "settings_policy"]);

      const enOnly = resolveChangedPanelTargets([delFile], { locale: "en" });
      expect(enOnly.views, `${delFile} en`).toEqual(["timeline_worktree_en", "timeline_host_en", "delegation_active_en", "settings_policy_en"]);
    }

    const enCatalogOnly = resolveChangedPanelTargets(["messages/en.json"]);
    expect(enCatalogOnly.locales).toEqual(["en"]);
    expect(enCatalogOnly.views.every((v) => v.endsWith("_en"))).toBe(true);
    expect(enCatalogOnly.views).toContain("delegation_active_en");
    expect(resolveChangedPanelTargets(["messages/en.json"], { locale: "zh-CN" }).skip).toBe(true);

    for (const unmapped of [
      "src/apps/plugin/policy-format.ts",
      "src/apps/plugin/worker.ts",
      "src/apps/plugin/hosts/session-jump.ts",
      "src/apps/plugin/panel.tsx",
      "src/apps/plugin/i18n/generated/messages.js",
      "orca-plugin.json",
    ]) {
      const res = resolveChangedPanelTargets([unmapped]);
      expect(res.skip, unmapped).toBe(false);
      expect(res.fullRebuild, unmapped).toBe(true);
      expect(res.views.length, unmapped).toBe(22);
      expect(res.views, unmapped).toContain("delegation_active");
      expect(res.views, unmapped).toContain("delegation_active_en");
    }
  });

  function makeTempGitPluginRepo(): { readonly dir: string; readonly scriptPath: string } {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-changed-repo-"));
    const dirs = [
      "assets",
      "bin",
      "src/apps/plugin/panel/policy",
      "src/kernel",
      "src/ports",
      "tools",
    ];
    for (const rel of dirs) mkdirSync(join(dir, rel), { recursive: true });
    writeFileSync(join(dir, "orca-plugin.json"), "{}\n", "utf8");
    writeFileSync(join(dir, "package.json"), "{}\n", "utf8");
    writeFileSync(join(dir, "bin/owlgate-worker.bundle.mjs"), "// bundle\n", "utf8");
    writeFileSync(join(dir, "src/apps/plugin/panel/policy/delegation-hints.ts"), "export const v = 1;\n", "utf8");
    writeFileSync(join(dir, "src/apps/plugin/delegation-demos.ts"), "export const d = 1;\n", "utf8");
    writeFileSync(join(dir, "tools/orca-panel-smoke.mjs"), "// smoke\n", "utf8");
    writeFileSync(join(dir, "tools/orca-smoke-assert.mjs"), "// assert\n", "utf8");
    writeFileSync(join(dir, "tools/panel-shots.ps1"), "# shots\n", "utf8");
    copyFileSync(join(REPO_ROOT, "tools/win-panel-check.sh"), join(dir, "tools/win-panel-check.sh"));
    copyFileSync(join(REPO_ROOT, "tools/resolve-changed-panel-views.mjs"), join(dir, "tools/resolve-changed-panel-views.mjs"));
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "OwlGate Test",
      GIT_AUTHOR_EMAIL: "test@owlgate.local",
      GIT_COMMITTER_NAME: "OwlGate Test",
      GIT_COMMITTER_EMAIL: "test@owlgate.local",
    };
    execFileSync("git", ["init", "-q"], { cwd: dir, env: gitEnv });
    execFileSync("git", ["add", "."], { cwd: dir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir, env: gitEnv });
    execFileSync("git", ["branch", "-f", "base-ref", "HEAD"], { cwd: dir, env: gitEnv });
    return { dir, scriptPath: join(dir, "tools/win-panel-check.sh") };
  }

  it.skipIf(!CAN_RUN_BASH)("requires an explicit Windows host and respects CLI, environment and local config precedence", () => {
    const repo = makeTempGitPluginRepo();
    const fake = makeFakeSshBin({ mode: "forbid" });
    const probe = (target = "", args: string[] = []) => spawnSync("bash", [repo.scriptPath, ...args], {
      cwd: repo.dir,
      env: { ...process.env, OWLGATE_WIN_HOST: target, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` },
      encoding: "utf8",
    });
    try {
      expect(probe().stderr).toContain("Set a Windows SSH target");
      expect(probe("-bad").status).toBe(2);
      expect(probe("env.example", ["--host", ""]).status).toBe(2);
      expect(existsSync(fake.callLog)).toBe(false);
      execFileSync("git", ["config", "--local", "owlgate.winHost", "local.example"], { cwd: repo.dir });
      expect(probe().stdout).toContain("local.example");
      expect(probe("env.example").stdout).toContain("env.example");
      expect(probe("env.example", ["--host", "cli.example"]).stdout).toContain("cli.example");
    } finally {
      rmSync(fake.binDir, { recursive: true, force: true });
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  function extractViewsFromLaunchLog(launchLogPath: string): string[] {
    const raw = readFileSync(launchLogPath, "utf8");
    const m = raw.match(/-Views '([^']+)'/);
    return m ? m[1]!.split(",").filter(Boolean) : [];
  }

  it("falls back to representative desktop views when Git discovery fails and skips clean diffs (F1)", () => {
    const repo = makeTempGitPluginRepo();
    const resolverPath = join(REPO_ROOT, "tools/resolve-changed-panel-views.mjs");
    try {
      const symlinkDir = process.platform !== "win32" ? mkdtempSync(join(tmpdir(), "owlgate-resolver-link-")) : null;
      const invokedResolver = symlinkDir ? join(symlinkDir, "resolve-changed-panel-views.mjs") : resolverPath;
      if (symlinkDir) symlinkSync(resolverPath, invokedResolver);
      try {
        const cleanRes = spawnSync(
          process.execPath,
          [invokedResolver, "--base", "base-ref", "--cwd", repo.dir],
          { cwd: REPO_ROOT, encoding: "utf8" },
        );
        expect(cleanRes.status, cleanRes.stderr).toBe(0);
        expect(JSON.parse(cleanRes.stdout)).toMatchObject({ skip: true, fullRebuild: false, changedCount: 0, views: [] });
      } finally {
        if (symlinkDir) rmSync(symlinkDir, { recursive: true, force: true });
      }

      const missingRes = spawnSync(
        process.execPath,
        [resolverPath, "--base", "missing-review-ref", "--cwd", repo.dir],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      expect(missingRes.status).toBe(0);
      expect(missingRes.stderr).toContain("falling back to representative desktop views");
      const missingJson = JSON.parse(missingRes.stdout) as { skip: boolean; fullRebuild: boolean; discoveryFailed: boolean; views: string[] };
      expect(missingJson.skip).toBe(false);
      expect(missingJson.fullRebuild).toBe(true);
      expect(missingJson.discoveryFailed).toBe(true);
      expect(missingJson.views).toHaveLength(22);
      expect(missingJson.views).toContain("delegation_active");
      expect(missingJson.views).toContain("delegation_active_en");

      const gitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: "OwlGate Test",
        GIT_AUTHOR_EMAIL: "test@owlgate.local",
        GIT_COMMITTER_NAME: "OwlGate Test",
        GIT_COMMITTER_EMAIL: "test@owlgate.local",
      };
      execFileSync("git", ["checkout", "--orphan", "orphan-no-base"], { cwd: repo.dir, env: gitEnv, stdio: "ignore" });
      execFileSync("git", ["add", "."], { cwd: repo.dir, env: gitEnv });
      execFileSync("git", ["commit", "-q", "-m", "orphan"], { cwd: repo.dir, env: gitEnv });

      const noMergeBaseRes = spawnSync(
        process.execPath,
        [resolverPath, "--base", "base-ref", "--cwd", repo.dir],
        { cwd: REPO_ROOT, encoding: "utf8" },
      );
      expect(noMergeBaseRes.status).toBe(0);
      expect(noMergeBaseRes.stderr).toContain("falling back to representative desktop views");
      const orphanJson = JSON.parse(noMergeBaseRes.stdout) as { skip: boolean; fullRebuild: boolean; discoveryFailed: boolean; views: string[] };
      expect(orphanJson.skip).toBe(false);
      expect(orphanJson.fullRebuild).toBe(true);
      expect(orphanJson.discoveryFailed).toBe(true);
      expect(orphanJson.views).toHaveLength(22);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!CAN_RUN_BASH)("passes resolved delegation_active/_en views and the representative fallback into win-panel-check.sh --shots --changed (F1/F3)", () => {
    const repo = makeTempGitPluginRepo();
    const fixture = makeFixtureTarball({
      "delegation_active-dark-360.png": "FAKE-PNG",
      "run.log": "mode: scenario\ndelegation_active dark 360 -> ok\n",
    });
    const outRoot = mkdtempSync(join(tmpdir(), "owlgate-changed-out-"));
    try {
      const runCheck = (args: readonly string[], tag: string) => {
        const fake = makeFakeSshBin({ mode: "ok", fixtureTar: fixture.tarPath });
        const outDir = join(outRoot, tag);
        const env = { ...process.env, OWLGATE_WIN_HOST: "test@desktop.example", PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
        try {
          const res = spawnSync("bash", [repo.scriptPath, "--shots", "--changed", ...args, "--out", outDir], {
            cwd: repo.dir,
            env,
            encoding: "utf8",
          });
          const launchText = existsSync(fake.launchLog) ? readFileSync(fake.launchLog, "utf8") : "";
          const views = existsSync(fake.launchLog) ? extractViewsFromLaunchLog(fake.launchLog) : [];
          return { res, launchText, views };
        } finally {
          rmSync(fake.binDir, { recursive: true, force: true });
        }
      };

      const clean = runCheck(["--base", "base-ref"], "clean");
      expect(clean.res.status, clean.res.stderr).toBe(0);
      expect(clean.res.stdout).toContain("SHOTS_STATUS=skipped");
      expect(clean.launchText).not.toContain("-DoShots");

      const missing = runCheck(["--base", "missing-review-ref"], "missing");
      expect(missing.res.status, missing.res.stderr).toBe(0);
      expect(missing.launchText).toContain("-DoShots");
      expect(missing.views).toHaveLength(22);
      expect(missing.views).toContain("delegation_active");
      expect(missing.views).toContain("delegation_active_en");

      writeFileSync(join(repo.dir, "src/apps/plugin/panel/policy/delegation-hints.ts"), "export const v = 2;\n", "utf8");
      const delAll = runCheck(["--base", "base-ref"], "del-all");
      expect(delAll.res.status, delAll.res.stderr).toBe(0);
      expect(delAll.views).toEqual([
        "timeline_worktree",
        "timeline_worktree_en",
        "timeline_host",
        "timeline_host_en",
        "delegation_active",
        "delegation_active_en",
        "settings_policy",
        "settings_policy_en",
      ]);

      const delEn = runCheck(["--base", "base-ref", "--locale", "en"], "del-en");
      expect(delEn.res.status, delEn.res.stderr).toBe(0);
      expect(delEn.views).toEqual(["timeline_worktree_en", "timeline_host_en", "delegation_active_en", "settings_policy_en"]);

      const delZh = runCheck(["--base", "base-ref", "--locale", "zh-CN"], "del-zh");
      expect(delZh.res.status, delZh.res.stderr).toBe(0);
      expect(delZh.views).toEqual(["timeline_worktree", "timeline_host", "delegation_active", "settings_policy"]);

      execFileSync("git", ["checkout", "--", "src/apps/plugin/panel/policy/delegation-hints.ts"], { cwd: repo.dir });
      writeFileSync(join(repo.dir, "src/apps/plugin/delegation-demos.ts"), "export const d = 2;\n", "utf8");
      const demosAll = runCheck(["--base", "base-ref"], "demos-all");
      expect(demosAll.res.status, demosAll.res.stderr).toBe(0);
      expect(demosAll.views).toContain("delegation_active");
      expect(demosAll.views).toContain("delegation_active_en");
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
      rmSync(fixture.dir, { recursive: true, force: true });
      rmSync(outRoot, { recursive: true, force: true });
    }
  });

  it.skipIf(!CAN_RUN_BASH)("rejects mutually exclusive --changed and --views flags in win-panel-check.sh", () => {
    const res = spawnSync("bash", [SCRIPT_PATH, "--shots", "--changed", "--views", "settings_policy"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("--views and --changed are mutually exclusive");
  });
});
