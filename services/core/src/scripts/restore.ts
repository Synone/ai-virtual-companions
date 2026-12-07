/**
 * `npm run restore`            lists available backups.
 * `npm run restore -- <name>`  restores one (stop the app first).
 */
import path from 'node:path';
import { loadConfig } from '../config.ts';
import { listBackups, restoreBackup } from '../modules/data/backup.ts';

const config = loadConfig();
const backups = listBackups(config.backupDir);
const requested = process.argv[2];

if (!requested) {
  if (backups.length === 0) {
    console.log('No backups found in', config.backupDir);
  } else {
    console.log('Available backups (newest first):');
    for (const b of backups) console.log(`  ${b.name}  ${(b.sizeBytes / 1024).toFixed(0)} KB`);
    console.log('\nStop the app, then run: npm run restore -- <backup name>');
  }
  process.exit(0);
}

const match = backups.find((b) => b.name === requested || b.name === path.basename(requested));
if (!match) {
  console.error(`Backup "${requested}" not found. Run "npm run restore" to list them.`);
  process.exit(1);
}
restoreBackup(match.file, config.dbFile);
console.log(`Restored ${match.name}. The previous database was kept as app.db.before-restore.`);
