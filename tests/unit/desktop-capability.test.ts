import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The desktop window loads the live site, and Tauri treats the URL named by
 * `frontendDist` as local content. So every permission granted here is granted
 * to whatever `iacbi.github.io` serves, with or without a `remote` field, and
 * the app calls nothing through IPC.
 */
const dir = fileURLToPath(new URL('../../desktop/src-tauri/capabilities/', import.meta.url));

describe('desktop capabilities', () => {
  it.each(readdirSync(dir).filter((f) => f.endsWith('.json')))('%s grants no IPC', (file) => {
    const cap = JSON.parse(readFileSync(dir + file, 'utf8')) as Record<string, unknown>;
    expect(cap['permissions']).toEqual([]);
    expect(cap['remote']).toBeUndefined();
  });
});
