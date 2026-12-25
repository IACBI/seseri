// @vitest-environment jsdom
/**
 * What schedules a sync.
 *
 * The transport is faked — this is about when the orchestrator decides to talk
 * to the server, not about the server. Keys, sealing and merging are real.
 */
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const transport = vi.hoisted(() => ({
  pulls: 0,
  pushes: 0,
  rev: 0,
  /** What the next pull hands back; null means "nothing stored yet". */
  remote: null as Uint8Array | null,
  /** The blob the last push sent. */
  last: null as Uint8Array | null,
  /** Answer the next pull or push with this instead. */
  nextPull: null as { kind: 'error'; retryAfterMs: number } | null,
  /** Whether each push asked for `keepalive`. */
  keepalive: [] as boolean[],
  skipKeepalive: false,
  /** Whether the server carries out a DELETE; a promise holds its answer back. */
  deletes: true as boolean | Promise<boolean>,
}));
vi.mock('./transport', () => ({
  SYNC_AVAILABLE: true,
  getSkewMs: () => 0,
  setSkewMs: () => undefined,
  pullBlob: async () => {
    transport.pulls++;
    if (transport.nextPull) {
      const res = transport.nextPull;
      transport.nextPull = null;
      return res;
    }
    return transport.remote
      ? { kind: 'ok', blob: transport.remote, rev: transport.rev }
      : { kind: 'empty' };
  },
  pushBlob: async (_id: string, blob: Uint8Array, _rev: number, o?: { keepalive?: boolean }) => {
    transport.keepalive.push(o?.keepalive === true);
    if (o?.keepalive && transport.skipKeepalive) return { kind: 'skipped' };
    transport.pushes++;
    transport.last = blob;
    return { kind: 'ok', rev: ++transport.rev };
  },
  deleteBlob: async () => transport.deletes,
}));

import {
  forgetRemote,
  initSync,
  linkSync,
  startSync,
  syncFlush,
  syncNow,
  syncSoon,
  syncState,
  unlinkSync,
} from './index';
import { decodeCode } from './code';
import { deriveKeys, openPayload, sealPayload } from './crypto';
import { emptyPayload } from './merge';
import type { SyncPayload } from './types';
import { isPlayed, loadPlayed, markPlayed, setPlayedStamped } from '../storage/played';
import { clearProgress, getProgress, loadProgress, setProgress } from '../storage/progress';

/** The debounce in index.ts. */
const DEBOUNCE_MS = 30_000;

/**
 * Sealing goes through WebCrypto and CompressionStream — real async work that
 * fake timers do not drive — so wait on the outcome, not on a number of turns.
 */
async function until(pred: () => boolean, label: string, ms = 4000): Promise<void> {
  // `performance.now`, not `Date.now`: it is not among the faked clocks here.
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error('timed out waiting for: ' + label);
}

/** Let any sync the last step started run to completion. */
async function idle(): Promise<void> {
  await until(() => syncState().status !== 'syncing', 'the sync to finish');
}

beforeAll(() => {
  // jsdom's Blob has no `.stream()`, which the gzip step in `sealPayload` uses.
  vi.stubGlobal('Blob', NodeBlob);
  localStorage.clear();
  loadPlayed();
  loadProgress();
  initSync(); // wires the listeners; nothing stored yet, so nothing to adopt
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await startSync();
  await until(() => syncState().status === 'ok', 'the first sync');
  transport.pulls = 0;
  transport.pushes = 0;
  transport.remote = null;
  transport.keepalive = [];
  transport.skipKeepalive = false;
  clearProgress();
});

afterEach(() => {
  vi.useRealTimers();
  unlinkSync();
  // Sealed with the pairing just dropped; the next test's fresh code could
  // not open it, and its first sync would stop at "unreadable".
  transport.remote = null;
});

describe('a played mark schedules a sync', () => {
  it('marking an episode heard by hand is pushed after the debounce', async () => {
    markPlayed('ep-1');

    vi.advanceTimersByTime(DEBOUNCE_MS - 1);
    await idle();
    expect(transport.pushes).toBe(0);

    vi.advanceTimersByTime(1);
    await until(() => transport.pushes === 1, 'the push');
    await idle();
    expect(transport.pulls).toBe(1);
  });

  it('marks written by an inbound merge do not schedule another sync', async () => {
    // Another device has heard ep-remote. Sealed with this pairing's own key,
    // exactly as that device would have.
    const code = syncState().code ?? '';
    const keys = await deriveKeys(decodeCode(code) as Uint8Array<ArrayBuffer>);
    transport.remote = await sealPayload(keys, {
      ...emptyPayload(),
      played: { 'ep-remote': { at: Date.now() } },
    });

    await syncNow();
    await idle();
    expect(isPlayed('ep-remote')).toBe(true); // the merge really wrote the mark
    const afterCycle = transport.pushes;

    // Without the `applying` guard, the mark the merge wrote would queue a
    // sync of its own, and that one the next — forever.
    vi.advanceTimersByTime(DEBOUNCE_MS * 2);
    await idle();
    expect(transport.pushes).toBe(afterCycle);
  });
});

describe('returning to the app', () => {
  it('pulls when the window regains focus, so a device left open sees the other one’s progress', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.now() + 11_000);
    window.dispatchEvent(new Event('focus'));
    await until(() => transport.pulls === 1, 'the pull');
    await idle();
  });

  it('does not pull again for a focus right after a sync', async () => {
    window.dispatchEvent(new Event('focus'));
    await idle();
    expect(transport.pulls).toBe(0);
  });
});

describe('a row older than one this device has seen', () => {
  async function sealForThisPairing(seq: number | undefined, mark: string): Promise<Uint8Array> {
    const keys = await deriveKeys(decodeCode(syncState().code ?? '') as Uint8Array<ArrayBuffer>);
    const payload = { ...emptyPayload(), played: { [mark]: { at: Date.now() } } };
    return sealPayload(keys, seq === undefined ? payload : { ...payload, seq });
  }

  async function lastPushedSeq(): Promise<number | undefined> {
    const keys = await deriveKeys(decodeCode(syncState().code ?? '') as Uint8Array<ArrayBuffer>);
    return (await openPayload(keys, transport.last as Uint8Array<ArrayBuffer>))?.seq;
  }

  it('numbers each push one above the last', async () => {
    expect(await lastPushedSeq()).toBe(1);

    markPlayed('ep-seq');
    await syncNow();
    await idle();

    expect(await lastPushedSeq()).toBe(2);
  });

  it('is neither applied nor overwritten', async () => {
    transport.remote = await sealForThisPairing(0, 'ep-replayed');
    const pushesBefore = transport.pushes;

    await syncNow();
    await idle();

    expect(isPlayed('ep-replayed')).toBe(false);
    expect(transport.pushes).toBe(pushesBefore);
    expect(syncState().status).toBe('error');
  });

  it('takes a row from a build that predates the counter', async () => {
    transport.remote = await sealForThisPairing(undefined, 'ep-legacy');

    await syncNow();
    await idle();

    expect(isPlayed('ep-legacy')).toBe(true);
    expect(syncState().status).toBe('ok');
  });

  it('continues numbering from the highest it has seen from another device', async () => {
    transport.remote = await sealForThisPairing(9, 'ep-ahead');

    await syncNow();
    await idle();

    expect(isPlayed('ep-ahead')).toBe(true);
    expect(await lastPushedSeq()).toBe(10);
  });

  it('forgets the mark on unlink, so a new pairing starts from zero', async () => {
    transport.remote = await sealForThisPairing(9, 'ep-before');
    await syncNow();
    await idle();
    unlinkSync();
    transport.remote = null; // sealed with the pairing just dropped

    await startSync();
    await until(() => syncState().status === 'ok', 'the new pairing to sync');

    expect(await lastPushedSeq()).toBe(1);
  });
});

describe('a cycle that changes nothing', () => {
  it('does not rewrite a row that already holds exactly what this device has', async () => {
    transport.remote = transport.last;
    await syncNow();
    await idle();
    expect(transport.pulls).toBe(1);
    expect(transport.pushes).toBe(0);
  });
});

async function opened(): Promise<SyncPayload | null> {
  const keys = await deriveKeys(decodeCode(syncState().code ?? '') as Uint8Array<ArrayBuffer>);
  return openPayload(keys, transport.last as Uint8Array<ArrayBuffer>);
}

describe('changing one’s mind on one device', () => {
  // The clock is moved by hand. A whole sync can fit in one millisecond, and
  // two positions with the same stamp have no later one.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  it('a jump back survives the next sync, seconds after the last one', async () => {
    setProgress('e', 1800);
    await syncNow();
    await idle();
    transport.remote = transport.last;

    vi.setSystemTime(Date.now() + 5000);
    setProgress('e', 120);
    await syncNow();
    await idle();

    expect(getProgress('e')).toBe(120);
    expect((await opened())?.progress['e']?.t).toBe(120);
  });

  it('also when the last write was the one made while hiding the app', async () => {
    setProgress('e', 1800);
    syncFlush(false);
    await until(() => transport.pushes === 1, 'the flush');
    await until(
      () => JSON.parse(localStorage.getItem('pp_sync') ?? '{}').rev === transport.rev,
      'the revision to be recorded',
    );
    transport.remote = transport.last;

    vi.setSystemTime(Date.now() + 5000);
    setProgress('e', 120);
    await syncNow();
    await idle();
    expect(getProgress('e')).toBe(120);
  });

  it('the furthest position still wins against another device', async () => {
    setProgress('e', 1800);
    await syncNow();
    await idle();
    transport.remote = transport.last;
    transport.rev++; // somebody else wrote since

    vi.setSystemTime(Date.now() + 5000);
    setProgress('e', 120);
    await syncNow();
    await idle();
    expect(getProgress('e')).toBe(1800);
  });
});

describe('leaving the app', () => {
  it('sends a payload too big for keepalive the ordinary way when only hidden', async () => {
    transport.skipKeepalive = true;
    setProgress('e', 10);
    syncFlush(false);
    await until(() => transport.pushes === 1, 'the push');
    expect(transport.keepalive).toEqual([true, false]);
  });

  it('does not try that while the page is going away', async () => {
    transport.skipKeepalive = true;
    setProgress('e', 10);
    syncFlush(true);
    await until(() => transport.keepalive.length === 1, 'the attempt');
    await new Promise((r) => setImmediate(r));
    expect(transport.pushes).toBe(0);
  });
});

describe('a history too big for one row', () => {
  it('is trimmed to what the server takes, newest kept', async () => {
    // Signed addresses as guids: long, and nothing for gzip to find.
    const id = () => Array.from({ length: 6 }, () => crypto.randomUUID()).join('');
    const at = Date.now();
    const ids = Array.from({ length: 1400 }, id);
    setPlayedStamped(Object.fromEntries(ids.map((x, i) => [x, at - (1400 - i) * 1000])), {});

    await syncNow();
    await idle();

    expect(syncState().status).toBe('ok');
    expect(transport.last?.byteLength).toBeLessThanOrEqual(128 * 1024);
    const kept = (await opened())?.played ?? {};
    expect(kept[ids[1399] as string]).toBeDefined();
    expect(kept[ids[0] as string]).toBeUndefined();
    setPlayedStamped({}, {});
  }, 20_000);
});

describe('a server that asks for a pause', () => {
  it('gets one, and the sync that was due happens after it', async () => {
    transport.nextPull = { kind: 'error', retryAfterMs: 120_000 };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await syncNow();
    await idle();
    expect(syncState().status).toBe('error');

    transport.pulls = 0;
    syncSoon(1000);
    vi.advanceTimersByTime(60_000);
    window.dispatchEvent(new Event('focus'));
    syncFlush(false);
    await idle();
    expect(transport.pulls).toBe(0);
    expect(transport.keepalive).toEqual([]);

    vi.advanceTimersByTime(60_000);
    await until(() => transport.pulls === 1, 'the retry');
    await idle();
  });
});

describe('pairing with a code whose row was deleted', () => {
  it('starts above any count the devices still paired can remember', async () => {
    const code = syncState().code ?? '';
    unlinkSync();
    await linkSync(code);
    await until(() => syncState().status === 'ok', 'the first sync');
    expect((await opened())?.seq).toBeGreaterThan(1_000_000_000);
  });
});

describe('deleting the server data', () => {
  afterEach(() => {
    transport.deletes = true;
  });

  it('unlinks once the server has done it', async () => {
    expect(await forgetRemote()).toBe(true);
    expect(syncState().linked).toBe(false);
  });

  it('keeps the code when it failed, which is what a second try needs', async () => {
    const code = syncState().code;
    transport.deletes = false;
    expect(await forgetRemote()).toBe(false);
    expect(syncState()).toMatchObject({ linked: true, code });
    expect(localStorage.getItem('pp_sync')).not.toBeNull();
  });

  it('holds back a sync until the answer, or it would write the row again', async () => {
    let settle = (_ok: boolean): void => undefined;
    transport.deletes = new Promise((r) => (settle = r));
    const gone = forgetRemote();
    await syncNow();
    settle(true);
    expect(await gone).toBe(true);
    await syncNow();
    expect([transport.pulls, transport.pushes]).toEqual([0, 0]);
  });

  it('runs the sync it held back when the row is still there', async () => {
    let settle = (_ok: boolean): void => undefined;
    transport.deletes = new Promise((r) => (settle = r));
    const failed = forgetRemote();
    await syncNow();
    settle(false);
    expect(await failed).toBe(false);
    await until(() => transport.pulls === 1, 'the held-back sync');
    await idle();
  });
});

describe('another window of the app', () => {
  it('turning sync off there stops it here, and is not undone', async () => {
    localStorage.removeItem('pp_sync');
    window.dispatchEvent(new StorageEvent('storage', { key: 'pp_sync' }));
    expect(syncState().linked).toBe(false);
    await syncNow();
    expect(localStorage.getItem('pp_sync')).toBeNull();
  });
});
