import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { defaultV1DbPath, SqliteV1Store } from "../../adapters/sqlite/store.js";

class ReadStore extends SqliteV1Store {
  private history?: ReturnType<SqliteV1Store["readStatusHistory"]>;
  private reviewWindow?: { since: number; earliest: number; rows: ReturnType<SqliteV1Store["readReviewerCasesHistory"]> };
  private version = -1;
  private readonly generation = randomUUID();

  revision(): string {
    const current = Number(this.db.prepare("PRAGMA data_version").get()?.["data_version"]);
    if (current !== this.version) {
      this.version = current;
      delete this.history;
      delete this.reviewWindow;
    }
    return `${this.generation}.${current}`;
  }

  override readStatusHistory(repo?: string | null) {
    return repo ? super.readStatusHistory(repo) : (this.history ??= super.readStatusHistory(repo));
  }

  override readReviewerCasesHistory(filter: Parameters<SqliteV1Store["readReviewerCasesHistory"]>[0]) {
    if (filter.repo || filter.limit) return super.readReviewerCasesHistory(filter);
    const cached = this.reviewWindow;
    const since = Date.parse(filter.sinceIso);
    if (cached && cached.since <= since && cached.earliest >= since) {
      return cached.rows;
    }
    const rows = super.readReviewerCasesHistory(filter);
    this.reviewWindow = { since, earliest: rows.length ? Date.parse(rows.at(-1)!.c.updatedAt) : Infinity, rows };
    return rows;
  }
}

export function forwardLedger(file = defaultV1DbPath()) {
  let opened: { id: string; store: ReadStore } | undefined;
  const close = () => { opened?.store.close(); opened = undefined; };
  const current = () => {
    const stat = statSync(file, { bigint: true });
    const id = `${stat.dev}:${stat.ino}`;
    if (id !== opened?.id) {
      close();
      opened = { id, store: new ReadStore(file, { readOnly: true }) };
    }
    const store = opened.store;
    return { store, revision: store.revision() };
  };
  return { current, close };
}
