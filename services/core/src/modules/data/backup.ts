import { copyFileSync, existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { openDatabase, isHealthy, type Db } from '../../db/connection.ts';

export interface BackupInfo {
  file: string;
  name: string;
  sizeBytes: number;
  createdAt: string;
}

const BACKUP_PREFIX = 'app-';
const DEFAULT_KEEP = 14;

/**
 * Snapshot the live database with VACUUM INTO: a consistent, compact copy that
 * is safe to take while the app is running.
 */
export function createBackup(db: Db, backupDir: string, label = 'manual', keep = DEFAULT_KEEP): BackupInfo {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = label.replace(/[^a-z0-9-]/gi, '').slice(0, 30) || 'manual';
  const file = path.join(backupDir, `${BACKUP_PREFIX}${stamp}-${safeLabel}.db`);
  db.prepare('VACUUM INTO ?').run(file);
  pruneBackups(backupDir, keep);
  return describe(file);
}

export function listBackups(backupDir: string): BackupInfo[] {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => name.startsWith(BACKUP_PREFIX) && name.endsWith('.db'))
    .map((name) => describe(path.join(backupDir, name)))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Replace the database file with a backup. Run only while the app is stopped
 * (use `npm run restore`). The current file is kept as app.db.before-restore.
 */
export function restoreBackup(backupFile: string, dbFile: string): void {
  const check = openDatabase(backupFile);
  const healthy = isHealthy(check);
  check.close();
  if (!healthy) throw new Error(`Backup ${path.basename(backupFile)} failed its integrity check.`);

  for (const suffix of ['-wal', '-shm']) rmSync(`${dbFile}${suffix}`, { force: true });
  if (existsSync(dbFile)) renameSync(dbFile, `${dbFile}.before-restore`);
  copyFileSync(backupFile, dbFile);
}

/**
 * Startup safety net: if the database is damaged, move it aside and restore the
 * newest healthy backup. Returns a human-readable note when it had to act.
 */
export function recoverIfCorrupt(dbFile: string, backupDir: string): string | null {
  if (!existsSync(dbFile)) return null;
  let healthy = false;
  try {
    const db = openDatabase(dbFile);
    healthy = isHealthy(db);
    db.close();
  } catch {
    healthy = false;
  }
  if (healthy) return null;

  for (const backup of listBackups(backupDir)) {
    try {
      const damaged = `${dbFile}.corrupt-${Date.now()}`;
      renameSync(dbFile, damaged);
      for (const suffix of ['-wal', '-shm']) rmSync(`${dbFile}${suffix}`, { force: true });
      copyFileSync(backup.file, dbFile);
      return `Database was damaged and was restored from ${backup.name}. The damaged file was kept as ${path.basename(damaged)}.`;
    } catch {
      continue;
    }
  }
  return 'Database failed its integrity check and no backup was available. See README: "Recovering data".';
}

function pruneBackups(backupDir: string, keep: number) {
  listBackups(backupDir)
    .slice(keep)
    .forEach((b) => rmSync(b.file, { force: true }));
}

function describe(file: string): BackupInfo {
  const stats = statSync(file);
  return {
    file,
    name: path.basename(file),
    sizeBytes: stats.size,
    createdAt: stats.mtime.toISOString(),
  };
}
