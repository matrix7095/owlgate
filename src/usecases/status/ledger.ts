import { existsSync } from "node:fs";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";
import type { RuntimeContext } from "../runtime.js";

/** Reads the ledger and never creates one: a machine without it gets the answers of an empty ledger. */
export function readLedger<T>(ctx: Pick<RuntimeContext, "v1DbPath" | "env">, query: (store: SqliteV1Store) => T): T {
  const file = ctx.v1DbPath ?? defaultV1DbPath(ctx.env), store = existsSync(file) ? new SqliteV1Store(file, { readOnly: true }) : new SqliteV1Store(":memory:");
  try { return query(store); } finally { store.close(); }
}
