/** `npm run backup`: take a snapshot of the local database right now. */
import { loadConfig } from '../config.ts';
import { openDatabase } from '../db/connection.ts';
import { createBackup } from '../modules/data/backup.ts';

const config = loadConfig();
const db = openDatabase(config.dbFile);
const backup = createBackup(db, config.backupDir, 'manual');
db.close();
console.log(`Backup saved: ${backup.file} (${(backup.sizeBytes / 1024).toFixed(0)} KB)`);
