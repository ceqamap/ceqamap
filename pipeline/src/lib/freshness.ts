/**
 * When we last read CEQAnet successfully. A build can run from stored data
 * while CEQAnet is unreachable, so the build time alone would overstate how
 * current the map is.
 */
import { loadArrivals } from './arrivals.ts';
import type { Storage } from './storage.ts';

export const LAST_INGEST_KEY = 'state/ingest.json';

export async function saveLastIngest(storage: Storage, at: string): Promise<void> {
  await storage.put(LAST_INGEST_KEY, JSON.stringify({ at }), { contentType: 'application/json' });
}

/** Falls back to the latest arrivals batch for storage written before this was recorded. */
export async function loadLastIngest(storage: Storage): Promise<string | null> {
  const bytes = await storage.get(LAST_INGEST_KEY);
  if (bytes) {
    try {
      const { at } = JSON.parse(new TextDecoder().decode(bytes)) as { at?: unknown };
      if (typeof at === 'string') return at;
    } catch {
      // Unreadable: use the fallback.
    }
  }
  const arrivals = await loadArrivals(storage);
  return arrivals && !arrivals.approximate ? arrivals.at : null;
}
