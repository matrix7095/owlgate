import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const defaultV1StateDir = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_STATE_DIR"]?.trim() || join(homedir(), ".local", "state", "owlgate");

export const defaultV1DbPath = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env["OWLGATE_V1_DB_PATH"]?.trim() || join(defaultV1StateDir(env), "owlgate.v1.sqlite");

export function resolveV1StateDir(ctx: { readonly stateDir?: string | undefined; readonly v1DbPath?: string | undefined; readonly env?: Readonly<Record<string, string | undefined>> | undefined }): string {
  const env = ctx.env ?? process.env;
  if (ctx.stateDir) return ctx.stateDir;
  if (env["OWLGATE_STATE_DIR"]?.trim()) return env["OWLGATE_STATE_DIR"].trim();
  const db = ctx.v1DbPath?.trim();
  return db && db !== ":memory:" && db !== env["OWLGATE_V1_DB_PATH"]?.trim() ? dirname(db) : defaultV1StateDir(env);
}
