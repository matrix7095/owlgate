import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isPlainObject } from "../../kernel/utils.js";

/** The reminders that one session has had already: per branch for a missing plan, per commit for a missing review. Losing this file only repeats a reminder, so no failure here reaches the caller. */
export interface RemindState { readonly primer?: string; readonly planReminded: Readonly<Record<string, number>>; readonly reviewReminded: Readonly<Record<string, number>> }
export const NOTHING_REMINDED: RemindState = { planReminded: {}, reviewReminded: {} };
const UNUSED_FILE_TTL_MS = 24 * 60 * 60 * 1000;

const readTimes = (raw: unknown): Record<string, number> =>
  isPlainObject(raw) ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]))) : {};

export function readRemindState(path: string): RemindState {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isPlainObject(raw)) return NOTHING_REMINDED;
    return {
      ...(typeof raw["primer"] === "string" ? { primer: raw["primer"] } : {}),
      planReminded: readTimes(raw["planReminded"]), reviewReminded: readTimes(raw["reviewReminded"]),
    };
  } catch { return NOTHING_REMINDED; }
}

export function writeRemindState(path: string, state: RemindState, nowMs: number): void {
  const dir = dirname(path), tmp = join(dir, `.tmp-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, JSON.stringify({ ...state, updatedAt: nowMs }), "utf8");
    renameSync(tmp, path);
    removeUnused(dir, path, nowMs);
  } catch {}
}

function removeUnused(dir: string, keep: string, nowMs: number): void {
  for (const path of readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => join(dir, name))) {
    if (path !== keep && nowMs - statSync(path).mtimeMs > UNUSED_FILE_TTL_MS) unlinkSync(path);
  }
}
