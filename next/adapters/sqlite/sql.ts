import type { DatabaseSync, StatementSync } from "node:sqlite";

export type SqlValue = string | number | null;
export type Row = Record<string, unknown>;

const MAX_STATEMENTS = 64, IDS_PER_QUERY = 400;

/** One database connection with a cache of prepared statements. */
export class Sql {
  private readonly statements = new Map<string, StatementSync>();
  constructor(readonly db: DatabaseSync) {}

  private use<T>(sql: string, run: (statement: StatementSync) => T): T {
    let statement = this.statements.get(sql);
    if (!statement) {
      if (this.statements.size >= MAX_STATEMENTS) this.statements.delete(this.statements.keys().next().value!);
      this.statements.set(sql, statement = this.db.prepare(sql));
    }
    try { return run(statement); } catch (err) {
      this.statements.delete(sql);
      throw err;
    }
  }

  get(sql: string, ...params: SqlValue[]): Row | undefined { return this.use(sql, (s) => s.get(...params)); }
  all(sql: string, ...params: SqlValue[]): Row[] { return this.use(sql, (s) => s.all(...params)); }
  /** Returns the number of changed rows. */
  run(sql: string, ...params: SqlValue[]): number { return Number(this.use(sql, (s) => s.run(...params)).changes); }

  /** Runs `sql` for the IDs in groups, with the marks for one group in place of `$IDS`. The statement is not cached, because its text depends on the count. */
  allByIds(sql: string, ids: readonly string[]): Row[] {
    const rows: Row[] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_QUERY) {
      const group = ids.slice(i, i + IDS_PER_QUERY);
      rows.push(...this.db.prepare(sql.replace("$IDS", group.map(() => "?").join(","))).all(...group));
    }
    return rows;
  }

  transaction<T>(run: () => T, begin: "BEGIN" | "BEGIN IMMEDIATE" = "BEGIN IMMEDIATE"): T {
    this.db.exec(begin);
    try {
      const result = run();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      try { this.db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }
}
