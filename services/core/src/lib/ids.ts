import { randomBytes } from 'node:crypto';

/**
 * UUIDv7: time-ordered, globally unique ids. They sort by creation time and
 * move cleanly to any future database (Postgres, cloud), unlike integer ids.
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  const ts = BigInt(now);
  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const nowIso = (): string => new Date().toISOString();

let lastMonotonic = 0;
/**
 * Like Date.now(), but never returns the same or an earlier value twice in this
 * process. Used for message timestamps so messages always sort in the order sent.
 */
export function monotonicNow(): number {
  const now = Date.now();
  lastMonotonic = now > lastMonotonic ? now : lastMonotonic + 1;
  return lastMonotonic;
}
