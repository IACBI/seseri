// @vitest-environment jsdom
/**
 * Restoring a backup is the one operation that can corrupt data on a device
 * that was never touched. A pre-sync file carries positions but no timestamps;
 * leaving the timestamps from before the restore in place would stamp
 * months-old positions as fresh, and the next merge would push them over the
 * other device's genuinely current data — where nobody restored anything and
 * nothing looks wrong.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_KEYS, exportBackup, isBackup, restoreBackup } from './backup';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, settings } from '../state/settings';
import { getProgress, loadProgress, saveProgressNow } from './progress';

const NOW = 1_700_000_000_000;

function seedSyncedDevice(): void {
  localStorage.setItem('pp_prog', JSON.stringify({ '111': 900 }));
  localStorage.setItem('pp_prog_at', JSON.stringify({ '111': NOW }));
  localStorage.setItem('pp_favs', JSON.stringify([{ id: 'f1', name: 'A', artist: '', art: '' }]));
  localStorage.setItem('pp_last_at', JSON.stringify({ f1: NOW }));
  localStorage.setItem('pp_subs_at', JSON.stringify({ f1: NOW }));
  localStorage.setItem('pp_subs_rm', JSON.stringify({ f9: NOW }));
  localStorage.setItem('pp_queue', JSON.stringify([]));
  localStorage.setItem('pp_queue_at', JSON.stringify(NOW));
  localStorage.setItem('pp_played', JSON.stringify({ '111': NOW }));
  localStorage.setItem('pp_played_rm', JSON.stringify({ '222': NOW }));
  localStorage.setItem('pp_feed_speed', JSON.stringify({ f1: 1.5 }));
  localStorage.setItem('pp_feed_trim', JSON.stringify({ f1: { intro: 30, outro: 15 } }));
  localStorage.setItem('pp_sort_auto', 'true');
}

/** What a backup taken before sync existed looks like: values, no stamps. */
const PRE_SYNC_FILE = JSON.stringify({
  exportedAt: '2026-01-01T00:00:00.000Z',
  pp_prog: { '111': 30 },
  pp_favs: [{ id: 'f2', name: 'B', artist: '', art: '' }],
  pp_queue: [],
});

beforeEach(() => {
  localStorage.clear();
});

describe('restoreBackup', () => {
  it('writes every key the file carries', () => {
    expect(restoreBackup(PRE_SYNC_FILE)).toBe(true);

    expect(JSON.parse(localStorage.getItem('pp_prog') ?? '{}')).toEqual({ '111': 30 });
  });

  it.each([
    ['pp_prog_at', 'pp_prog'],
    ['pp_last_at', 'pp_favs'],
    ['pp_subs_at', 'pp_favs'],
    ['pp_subs_rm', 'pp_favs'],
    ['pp_queue_at', 'pp_queue'],
  ])('drops the stale %s when the file restores %s without it', (stamp) => {
    seedSyncedDevice();

    restoreBackup(PRE_SYNC_FILE);

    expect(localStorage.getItem(stamp)).toBeNull();
  });

  it('keeps the sidecars a modern backup supplies', () => {
    seedSyncedDevice();
    const file = JSON.stringify({
      pp_prog: { '111': 30 },
      pp_prog_at: { '111': NOW - 86_400_000 },
    });

    restoreBackup(file);

    expect(JSON.parse(localStorage.getItem('pp_prog_at') ?? '{}')).toEqual({
      '111': NOW - 86_400_000,
    });
  });

  it('leaves a sidecar alone when the file does not restore its value either', () => {
    seedSyncedDevice();

    restoreBackup(JSON.stringify({ pp_settings: { theme: 'dark' } }));

    expect(JSON.parse(localStorage.getItem('pp_prog_at') ?? '{}')).toEqual({ '111': NOW });
  });

  it.each([
    ['malformed json', '{nope'],
    ['an array', '[]'],
    ['a bare string', '"hello"'],
    ['somebody else‑s json', '{"tracks":[1,2,3]}'],
  ])('refuses %s and changes nothing', (_label, text) => {
    seedSyncedDevice();

    expect(restoreBackup(text)).toBe(false);
    expect(JSON.parse(localStorage.getItem('pp_prog') ?? '{}')).toEqual({ '111': 900 });
  });
});

describe('a damaged file', () => {
  it.each([
    ['a string where the subscriptions go', { pp_favs: 'broken' }],
    ['subscriptions none of which can be read', { pp_favs: [null, 'x', {}] }],
    ['a list where the positions go', { pp_favs: [], pp_prog: [1, 2] }],
    ['a queue of something else', { pp_prog: {}, pp_queue: [{ id: 1 }] }],
    ['settings that are a number', { pp_settings: 3, pp_prog: {} }],
    ['positions none of which is a number', { pp_prog: { a: 'x', b: null } }],
    ['marks none of which has a time', { pp_prog: {}, pp_played: { a: 'yes' } }],
    ['skips none of which can be read', { pp_prog: {}, pp_feed_trim: { f1: 30 } }],
    ['skips that skip nothing', { pp_prog: {}, pp_feed_trim: { f1: {} } }],
    ['places to resume none of which can be read', { pp_prog: {}, lastPlayed: { f1: 7 } }],
    ['places to resume under a name no show has', { pp_prog: {}, lastPlayed: { at: 'e1' } }],
  ])('with %s is refused whole', (_label, file) => {
    seedSyncedDevice();
    const before = { ...localStorage };

    expect(restoreBackup(JSON.stringify(file))).toBe(false);
    expect(isBackup(JSON.stringify(file))).toBe(false);
    expect({ ...localStorage }).toEqual(before);
  });
});

describe('a file with one broken position', () => {
  it('still restores the others', () => {
    expect(restoreBackup(JSON.stringify({ pp_prog: { a: 'x', b: 30 } }))).toBe(true);
    loadProgress();
    expect(getProgress('b')).toBe(30);
  });
});

describe('a backup that does not fit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('leaves everything as it was and says it was not restored', () => {
    seedSyncedDevice();
    localStorage.setItem('pp_last_f1', '111');
    const before = { ...localStorage };
    const file = JSON.stringify({
      pp_favs: [{ id: 'f2', name: 'B', artist: '', art: '' }],
      pp_prog: { '999': 1 },
      pp_queue: [],
      lastPlayed: { f2: '999' },
    });
    const real = Storage.prototype.setItem;
    let writes = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k, v) {
      if (++writes === 3) throw new DOMException('full', 'QuotaExceededError');
      real.call(this, k, v);
    });

    expect(restoreBackup(file)).toBe(false);
    expect(isBackup(file)).toBe(true);
    expect({ ...localStorage }).toEqual(before);
  });
});

describe('the default sort order', () => {
  it('stays "oldest first" on the new device when that was a choice', () => {
    localStorage.setItem('pp_settings', JSON.stringify({ ...DEFAULT_SETTINGS, defaultSort: 'asc' }));
    localStorage.setItem('pp_sort_auto', 'true');
    const file = exportBackup();
    localStorage.clear();

    expect(restoreBackup(file)).toBe(true);
    expect(settings().defaultSort).toBe('asc');
  });
});

describe('played marks', () => {
  it('round-trip, so a restored device knows what it has heard', () => {
    seedSyncedDevice();
    const file = exportBackup();
    localStorage.clear();

    expect(restoreBackup(file)).toBe(true);
    expect(JSON.parse(localStorage.getItem('pp_played') ?? '{}')).toEqual({ '111': NOW });
    expect(JSON.parse(localStorage.getItem('pp_played_rm') ?? '{}')).toEqual({ '222': NOW });
  });

  it('drops stale tombstones when the file has marks but no tombstones', () => {
    // Same argument as every other sidecar: tombstones left over from before
    // the restore belong to marks that are no longer there, and would resurrect
    // episodes the listener had reset.
    seedSyncedDevice();
    expect(
      restoreBackup(
        JSON.stringify({ pp_prog: {}, pp_played: { '333': NOW } }),
      ),
    ).toBe(true);
    expect(localStorage.getItem('pp_played')).toBe(JSON.stringify({ '333': NOW }));
    expect(localStorage.getItem('pp_played_rm')).toBeNull();
  });
});

describe('per-show speeds', () => {
  it('travel with the backup, which is how a deliberate device move goes', () => {
    // Not synced — how fast you like to listen belongs to the device, like the
    // font size and the volume — so the backup file is the only way they move.
    seedSyncedDevice();
    const file = exportBackup();
    localStorage.clear();

    expect(restoreBackup(file)).toBe(true);
    expect(JSON.parse(localStorage.getItem('pp_feed_speed') ?? '{}')).toEqual({ f1: 1.5 });
  });
});

describe('per-show intro and outro skips', () => {
  it('travel with the backup like the speeds do', () => {
    seedSyncedDevice();
    const file = exportBackup();
    localStorage.clear();

    expect(restoreBackup(file)).toBe(true);
    expect(JSON.parse(localStorage.getItem('pp_feed_trim') ?? '{}')).toEqual({
      f1: { intro: 30, outro: 15 },
    });
  });
});

describe('exportBackup', () => {
  it('round-trips a synced device through export and restore', () => {
    seedSyncedDevice();
    const file = exportBackup();
    localStorage.clear();

    expect(restoreBackup(file)).toBe(true);

    for (const key of BACKUP_KEYS) {
      if (key === 'pp_settings') continue; // never seeded above
      expect(localStorage.getItem(key)).not.toBeNull();
    }
  });

  it('carries which episode each show was left on', () => {
    seedSyncedDevice();
    localStorage.setItem('pp_last_f1', '111');
    localStorage.setItem('pp_last_feed', '{"kind":"itunes","id":"1234"}');
    const file = exportBackup();
    localStorage.clear();
    localStorage.setItem('pp_last_f7', 'played-before-the-restore');

    restoreBackup(file);

    expect(localStorage.getItem('pp_last_f1')).toBe('111');
    expect(localStorage.getItem('pp_last_f7')).toBeNull();
    expect(JSON.parse(localStorage.getItem('pp_last_at') ?? '{}')).toEqual({ f1: NOW });
  });

  it('does not put a file’s pointer stamps on this device’s own pointers', () => {
    localStorage.setItem('pp_last_f1', 'here');
    restoreBackup(JSON.stringify({ pp_favs: [], pp_last_at: { f1: NOW } }));
    expect(JSON.parse(localStorage.getItem('pp_last_at') ?? '{}')).not.toHaveProperty('f1', NOW);
  });

  it('drops this device’s tombstones when the exporting one had none', () => {
    // Exported by a device that never changed a subscription since the sidecars
    // appeared: the list is there, and `pp_subs_rm` is written as null.
    localStorage.setItem('pp_favs', JSON.stringify([{ id: 'f1', name: 'A', artist: '', art: '' }]));
    const file = exportBackup();
    localStorage.clear();
    localStorage.setItem('pp_subs_rm', JSON.stringify({ f1: NOW }));

    restoreBackup(file);

    expect(localStorage.getItem('pp_subs_rm')).toBeNull();
  });

  it('never puts the pairing code in the file', () => {
    seedSyncedDevice();
    localStorage.setItem('pp_sync', JSON.stringify({ code: 'ZZSECRETZZ', rev: 3, skewMs: 0 }));

    expect(exportBackup()).not.toContain('ZZSECRETZZ');
  });
});

describe('restoring over a running app', () => {
  // `location.reload()` fires `beforeunload` and `pagehide`, and both write the
  // in-memory settings and positions back to storage (`persistAndPush` in
  // app.ts). A restore that only touched localStorage was therefore undone for
  // those two stores by the very reload that was meant to pick it up.
  it('keeps the restored settings and positions through the exit-time writes', () => {
    localStorage.setItem('pp_settings', JSON.stringify({ ...DEFAULT_SETTINGS, theme: 'dark' }));
    localStorage.setItem('pp_prog', JSON.stringify({ '111': 900 }));
    localStorage.setItem('pp_prog_at', JSON.stringify({ '111': NOW }));
    loadSettings();
    loadProgress();

    const file = JSON.stringify({
      pp_settings: { ...DEFAULT_SETTINGS, theme: 'light' },
      pp_prog: { '111': 30, '222': 45 },
      pp_prog_at: { '111': NOW - 1000, '222': NOW - 1000 },
    });
    expect(restoreBackup(file)).toBe(true);

    saveSettings();
    saveProgressNow();

    expect(JSON.parse(localStorage.getItem('pp_settings') ?? '{}').theme).toBe('light');
    expect(JSON.parse(localStorage.getItem('pp_prog') ?? '{}')).toEqual({ '111': 30, '222': 45 });
    expect(JSON.parse(localStorage.getItem('pp_prog_at') ?? '{}')).toEqual({
      '111': NOW - 1000,
      '222': NOW - 1000,
    });
  });

  it('does not write back the stamps a stamp-less file just discarded', () => {
    localStorage.setItem('pp_prog', JSON.stringify({ '111': 900 }));
    localStorage.setItem('pp_prog_at', JSON.stringify({ '111': NOW }));
    loadProgress();

    restoreBackup(PRE_SYNC_FILE);
    saveProgressNow();

    // The restored position must not wear the stamp of the one it replaced.
    expect(JSON.parse(localStorage.getItem('pp_prog_at') ?? '{}')).toEqual({});
  });
});
