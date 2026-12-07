import Database from 'better-sqlite3';

export type Db = Database.Database;

/** Opens the SQLite database with safe defaults. Pass ":memory:" in tests. */
export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma('journal_mode = WAL'); // crash-safe, concurrent reads
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

/** Fast structural check; returns true when the file is healthy. */
export function isHealthy(db: Db): boolean {
  const result = db.pragma('quick_check', { simple: true });
  return result === 'ok';
}
