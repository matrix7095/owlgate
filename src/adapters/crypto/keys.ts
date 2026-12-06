import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultConfigDir } from "../fs/config.js";

const ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;

export function sanitizeRepoKeyName(repoSlug: string): string {
  return repoSlug.replace(/[^A-Za-z0-9._-]+/g, "__");
}

export function keyFilePath(repoSlug: string, keysDir = join(defaultConfigDir(), "keys")): string {
  return join(keysDir, `${sanitizeRepoKeyName(repoSlug)}.key`);
}

function prevMetaPath(repoSlug: string, keysDir: string): string {
  return join(keysDir, `${sanitizeRepoKeyName(repoSlug)}.prev.json`);
}

export function ensureRepoKey(
  repoSlug: string,
  keysDir = join(defaultConfigDir(), "keys"),
): { readonly path: string; readonly key: string; readonly created: boolean } {
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  const filePath = keyFilePath(repoSlug, keysDir);
  if (existsSync(filePath)) {
    return { path: filePath, key: readFileSync(filePath, "utf8").trim(), created: false };
  }
  const key = randomBytes(32).toString("hex");
  writeFileSync(filePath, `${key}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);
  return { path: filePath, key, created: true };
}

export function readRepoKeys(
  repoSlug: string,
  nowMs = Date.now(),
  keysDir = join(defaultConfigDir(), "keys"),
): readonly string[] {
  const keys: string[] = [];
  const envCur = process.env["OWLGATE_ATTEST_KEY"];
  const envPrev = process.env["OWLGATE_ATTEST_KEY_PREV"];
  if (envCur) keys.push(envCur.trim());
  if (envPrev) keys.push(envPrev.trim());

  const filePath = keyFilePath(repoSlug, keysDir);
  if (existsSync(filePath)) {
    const k = readFileSync(filePath, "utf8").trim();
    if (k && !keys.includes(k)) keys.push(k);
  }
  const metaPath = prevMetaPath(repoSlug, keysDir);
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
        key?: string;
        expiresAtMs?: number;
      };
      if (meta.key && typeof meta.expiresAtMs === "number" && meta.expiresAtMs > nowMs) {
        if (!keys.includes(meta.key)) keys.push(meta.key);
      }
    } catch {
    }
  }
  return keys;
}

export function importRepoKey(
  repoSlug: string,
  rawKey: string,
  keysDir = join(defaultConfigDir(), "keys"),
): string {
  const trimmed = rawKey.trim();
  if (trimmed.length < 32) {
    throw new Error("Attestation key must be at least 32 characters.");
  }
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  const filePath = keyFilePath(repoSlug, keysDir);
  writeFileSync(filePath, `${trimmed}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);
  return filePath;
}

export function rotateRepoKey(
  repoSlug: string,
  nowMs = Date.now(),
  keysDir = join(defaultConfigDir(), "keys"),
): { readonly path: string; readonly newKey: string; readonly previousKey: string | null } {
  mkdirSync(keysDir, { recursive: true, mode: 0o700 });
  const filePath = keyFilePath(repoSlug, keysDir);
  const previousKey = existsSync(filePath) ? readFileSync(filePath, "utf8").trim() : null;
  const newKey = randomBytes(32).toString("hex");
  writeFileSync(filePath, `${newKey}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(filePath, 0o600);

  if (previousKey) {
    const metaPath = prevMetaPath(repoSlug, keysDir);
    writeFileSync(
      metaPath,
      JSON.stringify({ key: previousKey, expiresAtMs: nowMs + ROTATION_GRACE_MS }),
      { encoding: "utf8", mode: 0o600 },
    );
    chmodSync(metaPath, 0o600);
  }
  return { path: filePath, newKey, previousKey };
}

export function checkKeyPermissions(
  repoSlug: string,
  keysDir = join(defaultConfigDir(), "keys"),
): { readonly exists: boolean; readonly modeOk: boolean; readonly modeOctal: string | null } {
  const filePath = keyFilePath(repoSlug, keysDir);
  if (!existsSync(filePath)) {
    return { exists: false, modeOk: false, modeOctal: null };
  }
  if (process.platform === "win32") {
    return { exists: true, modeOk: true, modeOctal: "win32" };
  }
  const mode = statSync(filePath).mode & 0o777;
  return {
    exists: true,
    modeOk: (mode & 0o077) === 0,
    modeOctal: `0${mode.toString(8)}`,
  };
}
