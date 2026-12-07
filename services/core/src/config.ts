import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

export const APP_VERSION = '0.1.0';

/** Repository root (three levels up from services/core/src). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface CoreConfig {
  anthropicApiKey: string | undefined;
  llmProvider: 'claude' | 'fake';
  defaultModel: string;
  dataDir: string;
  dbFile: string;
  backupDir: string;
  port: number;
  host: string;
  webDistDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CoreConfig {
  const envFile = path.join(REPO_ROOT, '.env');
  if (env === process.env && existsSync(envFile)) loadDotenv({ path: envFile, quiet: true });

  const apiKey = env.ANTHROPIC_API_KEY?.trim() || undefined;
  const requested = env.LLM_PROVIDER?.trim().toLowerCase();
  const llmProvider: 'claude' | 'fake' =
    requested === 'fake' || requested === 'claude' ? requested : apiKey ? 'claude' : 'fake';

  const dataDir = path.resolve(REPO_ROOT, env.DATA_DIR?.trim() || './data');
  const backupDir = path.join(dataDir, 'backups');
  mkdirSync(backupDir, { recursive: true });

  return {
    anthropicApiKey: apiKey,
    llmProvider,
    defaultModel: env.DEFAULT_MODEL?.trim() || 'claude-haiku-5-5',
    dataDir,
    dbFile: path.join(dataDir, 'app.db'),
    backupDir,
    port: Number(env.CORE_PORT) || 4310,
    // Local only: never listen on the network interface.
    host: '127.0.0.1',
    webDistDir: path.join(REPO_ROOT, 'apps/web/dist'),
  };
}
