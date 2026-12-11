import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { validatePanelShotPng } from "../../tools/validate-panel-shot.mjs";

const REPO_ROOT = process.cwd();
const SCRIPT_PATH = join(REPO_ROOT, "tools/win-panel-check.sh");
const CAN_RUN_BASH = process.platform !== "win32";

function makeFakeSshBin(opts: {
  readonly mode: "forbid" | "ok" | "partial";
  readonly fixtureTar?: string;
  readonly raceCreateFiles?: { readonly dir: string; readonly files: Record<string, string> };
}): { readonly binDir: string; readonly callLog: string; readonly downloadDestLog: string } {
  const binDir = mkdtempSync(join(tmpdir(), "owlgate-fake-ssh-"));
  const callLog = join(binDir, "calls.log");
  const downloadDestLog = join(binDir, "download-dest.log");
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
  decoded="$(node -e 'process.stdout.write(Buffer.from(process.argv[1], "base64").toString("utf16le"))' "$b64" 2>/dev/null || true)"
fi
if [[ "$decoded" == *"GetTempPath"* ]]; then
  printf '%s\\r\\n' 'C:\\Users\\Test\\AppData\\Local\\Temp'
  exit 0
fi
if [[ "$decoded" == *"Remove-Item"* ]]; then
  exit 0
fi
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

  it("refuses a symlinked non-empty --out directory before transfer via shell entrypoint and npm alias", () => {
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

      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };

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

      const viaNpm = spawnSync(
        "npm",
        ["run", "--silent", "plugin:check:win", "--", "--shots", "--views", "settings_policy", "--out", linkDir],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(viaNpm.status).not.toBe(0);
      expect(viaNpm.stderr).toMatch(/--out directory is not empty/);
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
      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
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
        const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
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
      const env = { ...process.env, PATH: `${fake.binDir}:${process.env["PATH"] ?? ""}` };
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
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
  it("accepts clean dark/light panel PNGs and rejects wrong theme, border bleed, and short width", () => {
    const dir = mkdtempSync(join(tmpdir(), "owlgate-png-validator-"));
    try {
      const darkOk = join(dir, "dark-ok.png");
      const lightOk = join(dir, "light-ok.png");
      const bleed = join(dir, "bleed.png");
      writeFileSync(darkOk, buildSolidPng(360, 200, [23, 23, 23]));
      writeFileSync(lightOk, buildSolidPng(360, 200, [250, 250, 250]));
      writeFileSync(bleed, buildSolidPng(480, 200, [23, 23, 23], { x: 400, y: 2, rgb: [10, 14, 20] }));

      expect(validatePanelShotPng(darkOk, "dark", 360).ok).toBe(true);
      expect(validatePanelShotPng(lightOk, "light", 360).ok).toBe(true);
      expect(validatePanelShotPng(darkOk, "light", 360)).toMatchObject({ ok: false, reason: expect.stringContaining("light_canvas_too_dark") });
      expect(validatePanelShotPng(lightOk, "dark", 360)).toMatchObject({ ok: false, reason: expect.stringContaining("dark_canvas_too_bright") });
      expect(validatePanelShotPng(darkOk, "dark", 480)).toMatchObject({ ok: false, reason: expect.stringContaining("width_below_expected") });
      expect(validatePanelShotPng(bleed, "dark", 480)).toMatchObject({ ok: false, reason: expect.stringContaining("top_edge_nonuniform") });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
