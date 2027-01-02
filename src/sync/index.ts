import { onEngine, pbCurrent, pbPaused, pbSeekTo } from '../player/engine';
import { playing } from '../player/session';
import { queue } from '../state/queue';
import { signal } from '../state/signals';
import { local, onOtherTabWrite } from '../storage/local';
import { historyKey, plainId } from '../storage/history-key';
import { playedRevision } from '../storage/played';
import { saveProgressNow } from '../storage/progress';
import { subscriptions } from '../storage/subscriptions';
import { decodeCode, generateCode } from './code';
import { deriveKeys, fitsPlaintext, openPayload, sealPayload } from './crypto';
import type { SyncKeys } from './crypto';
import { SIMULTANEITY_MS, capPayload, emptyPayload, mergePayload } from './merge';
import { applyPayload, readLocalPayload } from './snapshot';
import {
  SYNC_AVAILABLE,
  deleteBlob,
  getSkewMs,
  pullBlob,
  pushBlob,
  setSkewMs,
} from './transport';
import type { PushResult } from './transport';
import type { SyncPayload } from './types';

/**
 * Orchestration: when to sync, and what to do with the result.
 *
 * The cycle is always pull → merge → apply → push. Pushing without pulling
 * first is what compare-and-set exists to prevent, so a 409 sends us back
 * through the merge rather than retrying the same blob.
 *
 * One rule outranks everything else here: a remote payload that cannot be read
 * — wrong code, corrupted row, a version this build does not understand —
 * never touches local state. Local is authoritative on every device; the blob
 * is a copy.
 */

const STATE_KEY = 'pp_sync';

/**
 * Long enough that a two-hour listen costs tens of writes rather than hundreds,
 * short enough not to matter: the forced pushes below cover every moment a user
 * would actually pick up the other device.
 */
const DEBOUNCE_MS = 30_000;

/**
 * A pause is the moment a listener walks to the other device, so it does not
 * wait the full debounce: a pause followed by an idle, still-visible screen
 * would otherwise never push until the tab is hidden.
 */
const PAUSE_DEBOUNCE_MS = 3_000;

/** Returning to the app pulls, but a quick alt-tab burst costs one cycle. */
const FOREGROUND_MIN_GAP_MS = 10_000;

/** Beyond this the payload is capped rather than rejected by the server. */
const MAX_ENTRIES = 1500;

/** The Worker's `MAX_BLOB_BYTES`. Ids are as long as a feed cares to make them, so
 * a count alone cannot promise a payload that fits. */
const MAX_BLOB_BYTES = 128 * 1024;

/** Longest a `retry-after` is believed for. */
const MAX_BACKOFF_MS = 60 * 60 * 1000;

const MAX_CONFLICT_RETRIES = 2;

export type SyncStatus =
  | 'idle'
  | 'syncing'
  | 'ok'
  | 'error'
  | 'unavailable'
  | 'unreadable'
  /** Not linked any more: the server data was deleted from another device. */
  | 'deleted';

export interface SyncState {
  linked: boolean;
  /** The pairing code, for the settings screen to show. */
  code: string | null;
  status: SyncStatus;
  lastSyncAt: number;
}

export const syncState = signal<SyncState>({
  linked: false,
  code: null,
  status: 'idle',
  lastSyncAt: 0,
});

interface Stored {
  code: string;
  rev: number;
  skewMs: number;
  /** Highest payload `seq` this device has seen; see `seen`. */
  seq?: number;
}

let keys: SyncKeys | null = null;
let rev = 0;
/**
 * Highest `seq` seen in, or pushed to, the server. A pulled payload below it is
 * an older copy of the row than one this device already knew (see
 * `SyncPayload.seq`), and is neither applied nor overwritten.
 */
let seen = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;
/** True while the server is asked to delete the row, which a sync would write again. */
let forgetting = false;
/** Pushes the server has yet to answer. */
const pushing = new Set<Promise<PushResult>>();
let wired = false;
/** True while a pull is being written, so its own writes do not queue a sync. */
let applying = false;
let lastAttemptAt = 0;
/** Entries per map in the last payload that fitted: how the server's row was cut. */
let entryCap = MAX_ENTRIES;
/** No automatic sync before this: the server asked for a pause. */
let notBefore = 0;
/** What the server held when this device last heard from it; null while unknown. */
let synced: SyncPayload | null = null;
/** Set by `linkSync` until the first pull answers; see its use there. */
let joining = false;

function store(): void {
  const code = syncState().code;
  if (!code) return;
  local.set(STATE_KEY, { code, rev, skewMs: getSkewMs(), seq: seen } satisfies Stored);
}

function setStatus(status: SyncStatus, touched = false): void {
  syncState.set({
    ...syncState(),
    status,
    lastSyncAt: touched ? Date.now() : syncState().lastSyncAt,
  });
}

/** The merge compares server-clock stamps, and this device's clock may be off. */
function nowServer(): number {
  return Date.now() + getSkewMs();
}

/**
 * The episode playing right now is left out of an inbound merge: a stale remote
 * value would land and be overwritten by the next `timeupdate` a second later,
 * which is a write storm and a visible flicker on the mini scrub.
 *
 * Only while it is actually playing. A loaded but paused episode used to be
 * excluded too, so the other device's newer position never reached it: play
 * resumed from where the element had stopped and the next `timeupdate` pushed
 * that older position over the newer one everywhere.
 */
function excluded(): Set<string> {
  const p = playing();
  return p && !pbPaused() ? new Set([historyKey(p.trackId, p.feedId)]) : new Set<string>();
}

/**
 * Move a loaded, paused episode to a strictly newer position from another
 * device, so pressing play here continues from there. Never while playing,
 * and never to a value this device wrote itself.
 */
function adoptHeldPosition(local: SyncPayload, merged: SyncPayload): void {
  const p = playing();
  if (!p || !pbPaused()) return;
  const key = historyKey(p.trackId, p.feedId);
  const own = merged.progress[key] || merged.played?.[key];
  const id = own ? key : (plainId(key) ?? key);
  const next = merged.progress[id];
  const before = local.progress[id];
  if (!next) {
    // Marked unplayed elsewhere, which means from the start.
    if (before && merged.played?.[id]?.unplayed) pbSeekTo(0);
    return;
  }
  if (before && next.at <= before.at) return;
  if (Math.abs(pbCurrent() - next.t) > 2) pbSeekTo(next.t);
}

/**
 * Derive the keys for a code and mark this device linked.
 *
 * Deliberately does NOT persist: `initSync` adopts a code it just read from
 * storage, and writing here would put `rev: 0` back over the revision that read
 * carried before the caller has had a chance to restore it. Losing the revision
 * is survivable — the first push 409s and the conflict path recovers — but it
 * costs a needless round trip on every cold start that crashes in the window.
 * Callers that create a *new* pairing store it themselves.
 */
async function adopt(codeText: string): Promise<boolean> {
  const bytes = decodeCode(codeText);
  if (!bytes) return false;
  keys = await deriveKeys(bytes);
  rev = 0;
  seen = 0;
  entryCap = MAX_ENTRIES;
  notBefore = 0;
  joining = false;
  synced = null;
  syncState.set({ linked: true, code: codeText, status: 'idle', lastSyncAt: 0 });
  return true;
}

/** Generate a fresh pairing code on this device. Returns it for display. */
export async function startSync(): Promise<string | null> {
  if (!SYNC_AVAILABLE) return null;
  const code = generateCode();
  if (!(await adopt(code))) return null;
  store();
  void syncNow();
  return code;
}

/** Pair with a code typed in from another device. */
export async function linkSync(typed: string): Promise<boolean> {
  if (!SYNC_AVAILABLE) return false;
  if (!(await adopt(typed))) return false;
  joining = true;
  store();
  await syncNow();
  return true;
}

/** Stop syncing on this device. Local listening history is untouched. */
export function unlinkSync(): void {
  dropPairing();
  local.remove(STATE_KEY);
}

function dropPairing(): void {
  // The pending debounce belongs to the pairing being dropped.
  if (timer) clearTimeout(timer);
  timer = null;
  keys = null;
  rev = 0;
  seen = 0;
  synced = null;
  syncState.set({ linked: false, code: null, status: 'idle', lastSyncAt: 0 });
}

/**
 * Delete the stored blob, then unlink here. The pairing is kept when the server
 * could not be told: its code is the only way to name the row on a second try.
 */
export async function forgetRemote(): Promise<boolean> {
  const target = keys;
  if (!target) return false;
  forgetting = true;
  // The first push creates the row, and would do so after a DELETE that
  // overtook it. No further one goes out while `forgetting`.
  await Promise.all(pushing);
  const ok = await deleteBlob(target.syncId);
  forgetting = false;
  const missed = again;
  again = false;
  if (ok && keys === target) unlinkSync();
  else if (missed) void syncNow();
  return ok;
}

/**
 * The server says this pairing's data was deleted. The code is finished on
 * every device, so stop here too, keeping what is on this one.
 */
function endPairing(): void {
  if (forgetting) {
    // `forgetRemote` is about to end it, or to fail and sync once more.
    again = true;
    return;
  }
  const saved = local.get<Partial<Stored> | null>(STATE_KEY, null);
  if (saved?.code && saved.code !== syncState().code) {
    followOtherTab(); // paired anew over there; that code is not the deleted one
    return;
  }
  unlinkSync();
  setStatus('deleted');
}

/**
 * `base` is the revision the payload was built on, read before it was sealed.
 * A pull that lands during the sealing moves `rev` on, and sending that one
 * would tell the server this payload had taken the newer row into account.
 */
function push(
  to: SyncKeys,
  sealed: Uint8Array<ArrayBuffer>,
  base: number,
  opts?: { keepalive?: boolean },
): Promise<PushResult> {
  const sent = pushBlob(to.syncId, sealed, base, opts);
  pushing.add(sent);
  return sent.finally(() => pushing.delete(sent));
}

/**
 * Write a merged payload, and hand back what was actually written.
 *
 * The re-read is load-bearing. Pulling is an `await`, and anything the user did
 * during it — unsubscribing, reordering the queue — is already in storage but
 * absent from the payload computed before it. Writing that payload wholesale
 * would silently undo their tap, and because the stores are replaced rather
 * than patched, even the tombstone recording the change would disappear.
 * Reading and writing here happen with no `await` between them, so there is no
 * window left.
 *
 * Returning the result also keeps the push honest: what goes to the server is
 * what this device now holds.
 */
function applyLocally(payload: SyncPayload, windowMs = SIMULTANEITY_MS): SyncPayload {
  applying = true;
  try {
    const mine = readLocalPayload(getSkewMs());
    const fresh = mergePayload(mine, payload, nowServer(), windowMs);
    // Most pulls bring nothing, and every store written redraws its view.
    if (sameContent(withoutSeq(mine), withoutSeq(fresh))) return fresh;
    applyPayload(fresh, getSkewMs(), excluded());
    adoptHeldPosition(mine, fresh);
    return fresh;
  } finally {
    applying = false;
  }
}

/**
 * True when `p` is older than something this device has already seen. A payload
 * without a `seq` comes from a build that predates the counter and is accepted.
 * Otherwise advances the high-water mark.
 */
function rolledBack(p: SyncPayload): boolean {
  if (p.seq === undefined) return false;
  if (p.seq < seen) return true;
  seen = p.seq;
  return false;
}

/**
 * Seal a payload, forgetting its oldest entries until the server will take it
 * and the other devices will open it. Null when even that is not enough.
 */
async function sealFitting(
  to: SyncKeys,
  payload: SyncPayload,
  seq: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  // From the top each time: what did not fit once may since have been removed.
  for (let cap = MAX_ENTRIES; ; cap = Math.floor(cap * 0.8)) {
    const capped = { ...capPayload(payload, cap), seq };
    if (fitsPlaintext(capped)) {
      const sealed = await sealPayload(to, capped);
      if (sealed.byteLength <= MAX_BLOB_BYTES) {
        entryCap = cap;
        return sealed;
      }
    }
    if (cap <= 50) return null;
  }
}

/** The server named a time to come back: hold automatic syncs, then try again. */
function backOff(retryAfterMs: number): void {
  if (retryAfterMs <= 0) return;
  notBefore = Date.now() + Math.min(retryAfterMs, MAX_BACKOFF_MS);
  if (timer) clearTimeout(timer); // one already due sooner would jump the pause
  timer = null;
  syncSoon(0);
}

async function pushMerged(merged: SyncPayload): Promise<boolean> {
  const active = keys;
  if (!active) return false;
  let payload = merged;
  let attempt = 0;

  for (;;) {
    const next = seen + 1;
    const base = rev;
    const sealed = await sealFitting(active, payload, next);
    if (keys !== active) return false;
    if (!sealed) {
      setStatus('error');
      return false;
    }
    if (forgetting) {
      again = true;
      return false;
    }
    const res = await push(active, sealed, base);
    if (keys !== active) return false; // an answer about a pairing since replaced

    if (res.kind === 'deleted') {
      endPairing();
      return false;
    }
    if (res.kind === 'ok') {
      rev = res.rev;
      seen = next;
      synced = comparable(payload);
      store();
      return true;
    }
    if (res.kind === 'conflict' && attempt++ < MAX_CONFLICT_RETRIES) {
      // Somebody wrote between our pull and our push. The 409 carried their
      // blob, so merge into it rather than retrying ours unchanged.
      const theirs = await openPayload(active, res.blob);
      if (keys !== active) return false;
      if (!theirs) {
        setStatus('unreadable');
        return false;
      }
      if (rolledBack(theirs)) {
        setStatus('error');
        return false;
      }
      payload = applyLocally(mergePayload(payload, theirs, nowServer()));
      rev = res.rev;
      continue;
    }
    setStatus(res.kind === 'unavailable' ? 'unavailable' : 'error');
    if (res.kind === 'error') backOff(res.retryAfterMs);
    return false;
  }
}

/** Key order differs between a merged and a decoded payload; content is what counts. */
function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical);
  if (!x || typeof x !== 'object') return x;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(x).sort()) out[k] = canonical((x as Record<string, unknown>)[k]);
  return out;
}

function sameContent(a: SyncPayload, b: SyncPayload): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** The counter differs between a merged payload and the stored one; content is what counts. */
function withoutSeq(p: SyncPayload): SyncPayload {
  const copy = { ...p };
  delete copy.seq;
  return copy;
}

/** A payload as the row would hold it, for telling whether there is news in it. */
function comparable(p: SyncPayload): SyncPayload {
  return withoutSeq(capPayload(p, entryCap));
}

/** One full cycle. Safe to call at any time; overlapping calls are serialised. */
export async function syncNow(): Promise<void> {
  const active = keys;
  if (!SYNC_AVAILABLE || !active) return;
  if (running || forgetting) {
    again = true;
    return;
  }
  running = true;
  notBefore = 0;
  lastAttemptAt = Date.now();
  setStatus('syncing');

  try {
    // Flush the throttled position write first, or the payload is up to five
    // seconds behind what the user just listened to.
    saveProgressNow();

    const pulled = await pullBlob(active.syncId);
    if (keys !== active) return;
    if (forgetting) {
      // The answer may already be that nothing is stored.
      again = true;
      return;
    }
    if (pulled.kind === 'deleted') {
      endPairing();
      return;
    }
    if (pulled.kind === 'unavailable') {
      setStatus('unavailable');
      return;
    }
    if (pulled.kind === 'error') {
      setStatus('error');
      backOff(pulled.retryAfterMs);
      return;
    }

    // Nobody has written since this device last did, so the row is an earlier
    // state of this device and not a second opinion: the later stamp wins.
    const windowMs = pulled.kind === 'ok' && pulled.rev === rev ? 0 : SIMULTANEITY_MS;
    let remote = emptyPayload();
    if (pulled.kind === 'ok') {
      const opened = await openPayload(active, pulled.blob);
      if (keys !== active) return;
      if (!opened) {
        // Wrong code or a clobbered row. Stop — pushing over it would destroy
        // whatever is actually there, and wiping local would destroy this
        // device's history for a fault that is entirely remote.
        setStatus('unreadable');
        return;
      }
      if (rolledBack(opened)) {
        // The server handed back a row older than one this device has seen.
        // Applying it would drag local state backwards and pushing would
        // entrench it, so leave both alone; the next push from any device
        // with a higher `seq` repairs the row.
        setStatus('error');
        return;
      }
      remote = opened;
      rev = pulled.rev;
      store();
    } else {
      rev = 0;
      // Typed in from another device, yet nothing is stored: the row was
      // swept. Devices still paired remember its count, and one starting
      // again at 1 would read to them as a replay until it caught up.
      if (joining) seen = Math.max(seen, Math.floor(nowServer() / 1000));
    }
    joining = false;

    const merged = applyLocally(
      mergePayload(readLocalPayload(getSkewMs()), remote, nowServer(), windowMs),
      windowMs,
    );

    // Every return to the foreground pulls now; most of those find nothing
    // new, and re-sealing and rewriting an identical row is wasted work.
    const capped = comparable(merged);
    if (pulled.kind === 'ok' && sameContent(capped, withoutSeq(remote))) {
      synced = capped;
      setStatus('ok', true);
      return;
    }
    if (await pushMerged(merged)) setStatus('ok', true);
  } finally {
    running = false;
    if (again) {
      again = false;
      // A backed-off cycle has already booked its own retry.
      if (Date.now() >= notBefore) void syncNow();
    }
  }
}

let timerDue = 0;

/** Coalesce bursts of activity into one sync; a sooner request pulls it forward. */
export function syncSoon(delayMs = DEBOUNCE_MS): void {
  if (!SYNC_AVAILABLE || !keys) return;
  const due = Math.max(Date.now() + delayMs, notBefore);
  if (timer) {
    if (due >= timerDue) return;
    clearTimeout(timer);
  }
  timerDue = due;
  timer = setTimeout(() => {
    timer = null;
    void syncNow();
  }, due - Date.now());
}

/** Pull what the other device did while this one was in the background. */
function syncOnReturn(): void {
  if (!keys || Date.now() < notBefore) return;
  if (Date.now() - lastAttemptAt < FOREGROUND_MIN_GAP_MS) return;
  void syncNow();
}

/**
 * Last-gasp push on the way out. Deliberately not a full cycle: there is no
 * time to pull and merge at unload, so this sends what we have and lets the
 * next launch resolve any conflict.
 *
 * `leaving` is false when the app was only hidden. The page is still running
 * then, so a payload over the keepalive allowance goes as an ordinary request
 * rather than not at all, and a conflict is worth resolving straight away.
 */
export function syncFlush(leaving = true): void {
  if (!SYNC_AVAILABLE || !keys || Date.now() < notBefore) return;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  saveProgressNow();
  const active = keys;
  const next = seen + 1;
  const base = rev;
  const snapshot = readLocalPayload(getSkewMs());
  // Every glance at another tab lands here, and most change nothing. Each push
  // is a write on the server and a pull for every other device.
  if (synced && sameContent(comparable(snapshot), synced)) return;
  void (async () => {
    const sealed = await sealFitting(active, snapshot, next);
    if (!sealed || keys !== active || forgetting) return;
    let res = await push(active, sealed, base, { keepalive: true });
    if (res.kind === 'skipped' && !leaving && keys === active && !forgetting) {
      res = await push(active, sealed, base);
    }
    if (keys !== active) return;
    if (res.kind === 'deleted') endPairing();
    else if (res.kind === 'ok' && res.rev > rev) {
      // The page outlived the push. Unrecorded, the next sync would take this
      // device's own row for somebody else's.
      rev = res.rev;
      seen = Math.max(seen, next);
      synced = comparable(snapshot);
      store();
    } else if (res.kind === 'conflict' && !leaving) {
      void syncNow();
    }
  })();
}

function wire(): void {
  if (wired) return;
  wired = true;
  onEngine((e) => {
    // Pause and end are the moments a listener is most likely to walk to the
    // other device; everything else rides the debounce.
    if (e.type === 'pause' || e.type === 'ended') syncSoon(PAUSE_DEBOUNCE_MS);
  });
  // Nothing else ever pulls on a device left open: a tab or desktop window
  // that sat in the background while the phone played kept offering the old
  // position until it next had something of its own to push.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncOnReturn();
    });
    window.addEventListener('focus', syncOnReturn);
    window.addEventListener('online', syncOnReturn);
  }
  // Subscribing or reordering the queue is worth carrying over promptly. The
  // `applying` guard is load-bearing: a pull writes these same signals, and
  // without it every sync would schedule the next one, forever.
  subscriptions.subscribe(() => {
    if (!applying) syncSoon();
  });
  queue.subscribe(() => {
    if (!applying) syncSoon();
  });
  // A mark set by hand is as deliberate as a subscribe. It used to wait for the
  // next pause or for the tab to close, so the other device kept offering an
  // episode the listener had just said they were done with.
  playedRevision.subscribe(() => {
    if (!applying) syncSoon();
  });
}

/**
 * Another tab paired, unpaired or synced. Its unlink matters most: this tab
 * still holding the keys would write the pairing back with its next sync.
 */
function followOtherTab(): void {
  const saved = local.get<Partial<Stored> | null>(STATE_KEY, null);
  if (!saved || typeof saved.code !== 'string') {
    if (keys) dropPairing();
  } else if (saved.code !== syncState().code) {
    restorePairing();
  } else {
    if (typeof saved.rev === 'number') rev = Math.max(rev, saved.rev);
    if (typeof saved.seq === 'number') seen = Math.max(seen, saved.seq);
  }
}

export function initSync(): void {
  if (!SYNC_AVAILABLE) return;
  wire();
  onOtherTabWrite([STATE_KEY], followOtherTab);
  restorePairing();
}

function restorePairing(): void {
  const saved = local.get<Partial<Stored> | null>(STATE_KEY, null);
  if (!saved || typeof saved.code !== 'string') return;
  const code = saved.code;
  if (typeof saved.skewMs === 'number') setSkewMs(saved.skewMs);

  void (async () => {
    if (!(await adopt(code))) {
      // A stored code that no longer parses is not recoverable; leaving it
      // would retry forever against an id we cannot derive.
      unlinkSync();
      return;
    }
    rev = typeof saved.rev === 'number' ? saved.rev : 0;
    seen =
      typeof saved.seq === 'number' && Number.isSafeInteger(saved.seq) && saved.seq > 0
        ? saved.seq
        : 0;
    await syncNow();
  })();
}
