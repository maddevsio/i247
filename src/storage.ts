import { DatabaseSync } from 'node:sqlite';

/** One SQLite transaction owns a complete domain command, including its journal. */
export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS records (
        kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
        PRIMARY KEY (kind, id)
      );`);
  }

  get<T>(kind: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM records WHERE kind = ? AND id = ?').get(kind, id);
    return row ? JSON.parse(String(row.value)) as T : undefined;
  }

  list<T>(kind: string): T[] {
    return this.db.prepare('SELECT value FROM records WHERE kind = ? ORDER BY rowid').all(kind)
      .map(row => JSON.parse(String(row.value)) as T);
  }

  put(kind: string, id: string, value: unknown): void {
    this.db.prepare(`INSERT INTO records(kind, id, value) VALUES (?, ?, ?)
      ON CONFLICT(kind, id) DO UPDATE SET value = excluded.value`).run(kind, id, JSON.stringify(value));
  }

  atomic<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void { this.db.close(); }
}
