import { createHash } from "node:crypto";
import { copyFileSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isPlainObject } from "../../kernel/utils.js";
import type { ReleaseAsset } from "../forge/latest-release.js";
import { runSync } from "../process.js";

export interface BundleUpgrade {
  readonly path: string; readonly asset: ReleaseAsset; readonly currentVersion: string; readonly targetVersion: string;
}

function verifyVersion(path: string, version: string): void {
  const result: unknown = JSON.parse(runSync(process.execPath, [path, "version", "--json"], { timeoutMs: 10_000 }));
  if (!isPlainObject(result) || result["ok"] !== true || !isPlainObject(result["data"]) || result["data"]["version"] !== version) {
    throw new Error(`Expected OwlGate v${version} at ${path}.`);
  }
}

function verifyBytes(bytes: Buffer, asset: ReleaseAsset): void {
  if (bytes.length !== asset.size || `sha256:${createHash("sha256").update(bytes).digest("hex")}` !== asset.digest) {
    throw new Error("The input does not match the size and SHA-256 of the official release.");
  }
}

function swapBundle({ path, asset, currentVersion, targetVersion }: BundleUpgrade, bytes: Buffer): void {
  const installed = lstatSync(path);
  if (!installed.isFile()) throw new Error("Expected a regular OwlGate CLI bundle.");
  verifyVersion(path, currentVersion);
  const dir = mkdtempSync(join(dirname(path), ".upgrade-")), staged = join(dir, "next.mjs"), backup = join(dir, "previous.mjs");
  let keepBackup = false;
  try {
    writeFileSync(staged, bytes, { flag: "wx", mode: installed.mode & 0o777 });
    verifyBytes(readFileSync(staged), asset);
    verifyVersion(staged, targetVersion);
    copyFileSync(path, backup);
    renameSync(staged, path);
    try {
      verifyBytes(readFileSync(path), asset);
      verifyVersion(path, targetVersion);
    } catch (err) {
      try { renameSync(backup, path); }
      catch {
        keepBackup = true;
        throw new Error(`Could not restore OwlGate. Recover the previous bundle from ${backup}.`, { cause: err });
      }
      throw err;
    }
  } finally {
    if (!keepBackup) rmSync(dir, { recursive: true, force: true });
  }
}

export function applyBundle(upgrade: BundleUpgrade, input: string): void {
  const bytes = Buffer.from(input);
  verifyBytes(bytes, upgrade.asset);
  const bin = dirname(upgrade.path), root = dirname(bin), lock = join(root, ".install.lock");
  if (!lstatSync(root).isDirectory() || !lstatSync(bin).isDirectory()) throw new Error("Expected regular OwlGate install directories.");
  // The paired-host plugin installer uses the same PID lock.
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  try { swapBundle(upgrade, bytes); }
  finally { rmSync(lock, { force: true }); }
}
