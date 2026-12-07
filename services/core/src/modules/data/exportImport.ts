import { createHash } from 'node:crypto';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  ExportBundle,
  type ExportData,
} from '@avc/contracts';
import type { Repositories } from '../../repositories/types.ts';

export function checksumOf(data: ExportData): string {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

/**
 * Everything the user owns, as one portable JSON document. The same format is
 * the manual backup, the import format and the future cloud-migration payload.
 */
export function exportBundle(repos: Repositories, meta: { appVersion: string; schemaVersion: number }): ExportBundle {
  const { conversations, messages } = repos.conversations.listAllForExport();
  const data: ExportData = {
    characters: repos.characters.listAllForExport(),
    conversations,
    messages,
    memories: repos.memories.listAllForExport(),
    usage: repos.usage.listAllForExport(),
    profile: repos.settings.getProfile(),
    settings: repos.settings.getSettings(),
  };
  return {
    manifest: {
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      appVersion: meta.appVersion,
      schemaVersion: meta.schemaVersion,
      exportedAt: new Date().toISOString(),
      counts: {
        characters: data.characters.length,
        conversations: data.conversations.length,
        messages: data.messages.length,
        memories: data.memories.length,
        usage: data.usage.length,
      },
      checksum: checksumOf(data),
    },
    data,
  };
}

export class ImportError extends Error {}

/**
 * Replaces all current data with the bundle's contents, atomically: either
 * everything imports or nothing changes. Callers take a backup first.
 */
export function importBundle(repos: Repositories, input: unknown): ExportBundle['manifest']['counts'] {
  const parsed = ExportBundle.safeParse(input);
  if (!parsed.success) {
    throw new ImportError(`This file is not a valid export: ${parsed.error.issues[0]?.message ?? 'unknown error'}`);
  }
  const { manifest, data } = parsed.data;
  if (manifest.formatVersion > EXPORT_FORMAT_VERSION) {
    throw new ImportError('This export was made by a newer version of the app. Update the app first.');
  }
  if (checksumOf(data) !== manifest.checksum) {
    throw new ImportError('The export file appears to be damaged (checksum mismatch).');
  }

  repos.transaction(() => {
    repos.wipeAll();
    data.characters.forEach((c) => repos.characters.insertRaw(c));
    repos.conversations.insertRaw(data.conversations, data.messages);
    repos.memories.insertRaw(data.memories);
    repos.usage.insertRaw(data.usage);
    repos.settings.setProfile(data.profile);
    repos.settings.setSettings(data.settings);
  });
  return manifest.counts;
}
