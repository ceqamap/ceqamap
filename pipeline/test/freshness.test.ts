import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { saveArrivals } from '../src/lib/arrivals.ts';
import { loadLastIngest, saveLastIngest } from '../src/lib/freshness.ts';
import type { Storage } from '../src/lib/storage.ts';

function memoryStorage(): Storage {
  const files = new Map<string, Uint8Array>();
  return {
    get: async (key) => files.get(key) ?? null,
    put: async (key, body) => {
      files.set(key, new TextEncoder().encode(String(body)));
    },
    list: async (prefix) => [...files.keys()].filter((k) => k.startsWith(prefix)),
    delete: async (key) => {
      files.delete(key);
    },
  };
}

describe('last successful ingest', () => {
  it('prefers the recorded time, then the latest arrivals batch, else nothing', async () => {
    const storage = memoryStorage();
    assert.equal(await loadLastIngest(storage), null);
    await saveArrivals(storage, { at: '2026-12-02T15:08:00.000Z', docs: [] });
    assert.equal(await loadLastIngest(storage), '2026-12-02T15:08:00.000Z');
    await saveLastIngest(storage, '2026-12-05T10:00:00.000Z');
    assert.equal(await loadLastIngest(storage), '2026-12-05T10:00:00.000Z');
  });
});
