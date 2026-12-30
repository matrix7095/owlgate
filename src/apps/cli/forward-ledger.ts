import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";

type History = ReturnType<SqliteV1Store["readStatusHistory"]>;
type HistoryFilter = Parameters<SqliteV1Store["readReviewerCasesHistory"]>[0];

/** History lasts until the next write, but worker confirmation can expire between reads. */
class ReadStore extends SqliteV1Store {
  private readonly generation = randomUUID();
  private dataVersion = -1;
  private history: History | null = null;
  private reviews: { readonly sinceMs: number; readonly earliestMs: number; readonly rows: History } | null = null;

  /** Changes with every write, and with every start of this process. */
  revision(): string {
    const current = Number(this.db.prepare("PRAGMA data_version").get()?.["data_version"]);
    if (current !== this.dataVersion) [this.dataVersion, this.history, this.reviews] = [current, null, null];
    return `${this.generation}.${current}`;
  }

  override readStatusHistory(repo?: string | null): History {
    if (repo) return super.readStatusHistory(repo);
    if (!this.history) return (this.history = super.readStatusHistory());
    const now = Date.now();
    let updated: History[number][] | undefined;
    for (const [index, entry] of this.history.entries()) {
      if (entry.c.status !== "running") continue;
      const unconfirmedSince = this.unconfirmedSince(entry.c, now);
      if (unconfirmedSince === entry.c.unconfirmedSince) continue;
      const { unconfirmedSince: _, ...c } = entry.c;
      updated ??= this.history.slice();
      updated[index] = { ...entry, c: unconfirmedSince ? { ...c, unconfirmedSince } : c };
    }
    if (!updated) return this.history;
    // A write during the owner lookups invalidates the snapshot we started with.
    this.revision();
    this.history = this.history ? updated : super.readStatusHistory();
    return this.history;
  }

  /** The start of the period moves with the clock. The same rows are right for as long as none of them has dropped out. */
  override readReviewerCasesHistory(filter: HistoryFilter): History {
    if (filter.repo || filter.limit) return super.readReviewerCasesHistory(filter);
    const sinceMs = Date.parse(filter.sinceIso), known = this.reviews;
    if (known && known.sinceMs <= sinceMs && known.earliestMs >= sinceMs) return known.rows;
    const rows = super.readReviewerCasesHistory(filter), last = rows.at(-1);
    this.reviews = { sinceMs, earliestMs: last ? Date.parse(last.c.updatedAt) : Infinity, rows };
    return rows;
  }
}

/** Opens the ledger once, and again when its file was replaced. */
export function forwardLedger(file = defaultV1DbPath()): { readonly current: () => { readonly store: SqliteV1Store; readonly revision: string }; readonly close: () => void } {
  let opened: { readonly id: string; readonly store: ReadStore } | null = null;
  const close = () => { opened?.store.close(); opened = null; };
  const current = () => {
    const { dev, ino } = statSync(file, { bigint: true }), id = `${dev}:${ino}`;
    if (opened?.id !== id) { close(); opened = { id, store: new ReadStore(file, { readOnly: true }) }; }
    const { store } = opened!;
    return { store, revision: store.revision() };
  };
  return { current, close };
}
