import { local, onOtherTabWrite } from './local';

/**
 * Resume positions: history key (`history-key.ts`) → seconds. Legacy key `pp_prog`.
 * The app reads and saves them through `played.ts`, which knows the older keys.
 */
let prog: Record<string, number> = {};

/**
 * When each position was written: episode id → ms epoch. Sidecar key
 * `pp_prog_at`, deliberately *not* folded into `pp_prog`.
 *
 * Cross-device sync needs a timestamp per entry to resolve conflicts, but
 * changing the shape of `pp_prog` would invalidate every backup file ever
 * exported and make a rollback a data migration. Kept beside it, the timestamps
 * are additive: an older build ignores this key, and deleting it costs nothing
 * but conflict resolution (a missing stamp reads as 0, which loses to nothing —
 * see `SIMULTANEITY_MS` in src/sync/merge.ts).
 */
let progAt: Record<string, number> = {};

/** Same idea for the per-feed last-played pointers. Key `pp_last_at`. */
let lastAt: Record<string, number> = {};

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let onQuotaPruned: (() => void) | null = null;
/** Positions set here and not written yet, which another tab cannot have seen. */
const unsaved = new Set<string>();

const LAST_PREFIX = 'pp_last_';

/**
 * A plain object of finite numbers, whatever was stored. `typeof` alone lets an
 * array through, and an array that is later given string keys serialises back
 * as `[]`: saved positions would stop persisting without any error.
 */
function asRecord(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v)) {
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = n;
  }
  return out;
}

export function loadProgress(): void {
  prog = asRecord(local.get<unknown>('pp_prog', {}));
  progAt = asRecord(local.get<unknown>('pp_prog_at', {}));
  lastAt = asRecord(local.get<unknown>('pp_last_at', {}));

  // Stamps for positions that no longer exist would accumulate forever, since
  // pruning only ever touches `prog`.
  for (const k of Object.keys(progAt)) {
    if (!(k in prog)) delete progAt[k];
  }

  stampPointers();
}

function stampPointers(): void {
  // Pointers written before the sidecar existed report 0 rather than going
  // missing, so a first sync merges them instead of ignoring them.
  for (const feedId of pointerFeeds()) {
    if (!(feedId in lastAt)) lastAt[feedId] = 0;
  }
}

function pointerFeeds(): string[] {
  return local
    .keys(LAST_PREFIX)
    // `pp_last_at` (the stamp map) and `pp_last_feed` share the prefix but are
    // not per-feed pointers; counting them made a phantom feed "at"/"feed".
    .filter((key) => key !== 'pp_last_at' && key !== 'pp_last_feed')
    .map((key) => key.slice(LAST_PREFIX.length));
}

/**
 * Every write replaces the whole map, so a second tab or the installed window
 * left open with an old copy would put its stale positions back over this
 * one's the moment it is hidden — and sync would carry them to every device.
 * Taking the other tab's newer entries keeps both copies current, and so does
 * dropping what it deleted: "mark unplayed" in one tab otherwise got its old
 * position back from the next one to be hidden.
 */
function adoptOtherTabWrites(): void {
  const theirs = asRecord(local.get<unknown>('pp_prog', {}));
  const theirAt = asRecord(local.get<unknown>('pp_prog_at', {}));
  for (const id of Object.keys(prog)) {
    if (id in theirs || unsaved.has(id)) continue;
    delete prog[id];
    delete progAt[id];
  }
  for (const [id, t] of Object.entries(theirs)) {
    const at = theirAt[id];
    if (prog[id] !== undefined && (at ?? 0) <= (progAt[id] ?? 0)) continue;
    prog[id] = t;
    if (at !== undefined) progAt[id] = at;
  }
  // Pointers are written as they change, so storage is always the truth.
  lastAt = asRecord(local.get<unknown>('pp_last_at', {}));
  stampPointers();
}

onOtherTabWrite(['pp_prog', 'pp_prog_at', 'pp_last_at'], adoptOtherTabWrites);

export function getProgress(id: string): number {
  return prog[id] ?? 0;
}

/** When the saved position was written, ms epoch; 0 when unknown or absent. */
export function progressStamp(id: string): number {
  return progAt[id] ?? 0;
}

export function setProgress(id: string, seconds: number): void {
  // A seek on a paused element fires `timeupdate` at the position it already
  // holds — including the seek sync makes to adopt another device's position.
  // Restamping that with this device's `now` would claim the other device's
  // write as a newer local one and win every later conflict with it.
  const cur = prog[id];
  if (cur !== undefined && Math.abs(cur - seconds) < 1) return;
  prog[id] = seconds;
  progAt[id] = Date.now();
  unsaved.add(id);
  scheduleSave();
}

/**
 * Forget one episode's position. Used by "mark as unplayed", which means start
 * it again from the beginning rather than from where it was abandoned.
 */
export function clearProgressFor(episodeId: string): void {
  if (prog[episodeId] === undefined && progAt[episodeId] === undefined) return;
  delete prog[episodeId];
  delete progAt[episodeId];
  saveProgressNow();
}

export function clearProgress(): void {
  prog = {};
  progAt = {};
  lastAt = {};
  saveProgressNow();
}

/** Quota recovery: drop the least recently written half of saved positions. */
function pruneProgress(): void {
  // By stamp, not insertion order: merges and remaps insert in arbitrary order,
  // which would throw away positions the listener is in the middle of.
  const keys = Object.keys(prog).sort((a, b) => (progAt[a] ?? 0) - (progAt[b] ?? 0));
  for (const k of keys.slice(0, Math.ceil(keys.length / 2))) {
    delete prog[k];
    delete progAt[k];
  }
  local.set('pp_prog', prog);
  local.set('pp_prog_at', progAt);
  onQuotaPruned?.();
}

/** UI hook: called once when quota forces pruning (shows a status message). */
export function setQuotaListener(fn: () => void): void {
  let warned = false;
  onQuotaPruned = () => {
    if (!warned) {
      warned = true;
      fn();
    }
  };
}

/**
 * Positions first, stamps second, and never the other way round.
 *
 * If the second write fails on quota the result is a real position wearing a
 * stale or absent stamp, which loses its next conflict — harmless. Reversed, it
 * would be a fresh stamp on an old position, which would beat genuinely newer
 * data on the other device.
 */
function writeAll(): void {
  local.set('pp_prog', prog, pruneProgress);
  local.set('pp_prog_at', progAt);
  local.set('pp_last_at', lastAt);
  unsaved.clear();
}

/** Throttled: at most one write per 5 s while playing. */
function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    writeAll();
    saveTimer = null;
  }, 5000);
}

export function saveProgressNow(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  writeAll();
}

/** Last-played episode per feed. Legacy keys `pp_last_<feedId>`. */
export function getLastPlayed(feedId: string): string | null {
  return local.rawGet(LAST_PREFIX + feedId);
}

/** When this feed was last played; 0 when that was before it was recorded. */
export function lastPlayedAt(feedId: string): number {
  return lastAt[feedId] ?? 0;
}

export function setLastPlayed(feedId: string, episodeId: string): void {
  local.rawSet(LAST_PREFIX + feedId, episodeId);
  lastAt[feedId] = Date.now();
  local.set('pp_last_at', lastAt);
}

/** Every per-feed pointer, for the backup file. */
export function lastPlayedPointers(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const feedId of pointerFeeds()) {
    const ep = getLastPlayed(feedId);
    if (ep) out[feedId] = ep;
  }
  return out;
}

/**
 * The writes that replace the stored pointers with a backup's, for
 * `local.writeAll`. Whatever does not fit is left out.
 */
export function pointerWrites(pointers: object): Map<string, string | null> {
  const writes = new Map<string, string | null>();
  for (const feedId of pointerFeeds()) writes.set(LAST_PREFIX + feedId, null);
  for (const [feedId, ep] of Object.entries(pointers)) {
    if (!feedId || feedId === 'at' || feedId === 'feed') continue;
    if (typeof ep === 'string' && ep) writes.set(LAST_PREFIX + feedId, ep);
  }
  return writes;
}

/**
 * Move saved positions (and their stamps) from one episode id to another.
 *
 * The one caller is the Apple→RSS archive switch: the same episode is `trackId`
 * 1000123 to Apple and `<guid>abc` in the show's own feed, and without this
 * every position a listener had saved would be orphaned the moment the full
 * archive replaced the truncated listing. Returns how many moved.
 *
 * When both ids hold a position the later one stays. The destination is not
 * always it: a show whose archive could not be read falls back to Apple's ids
 * for a while, and what was heard then is newer than the feed-id entry.
 */
export function remapProgressIds(pairs: ReadonlyArray<readonly [string, string]>): number {
  let moved = 0;
  let changed = false;
  for (const [from, to] of pairs) {
    if (from === to) continue;
    const value = prog[from];
    if (value === undefined) continue;
    const at = progAt[from];
    if (prog[to] === undefined || (at ?? 0) > (progAt[to] ?? 0)) {
      prog[to] = value;
      if (at !== undefined) progAt[to] = at;
      moved++;
    }
    delete prog[from];
    delete progAt[from];
    changed = true;
  }
  if (changed) saveProgressNow();
  return moved;
}

/** Point a feed's last-played marker at a new episode id. */
export function remapLastPlayed(feedId: string, pairs: ReadonlyArray<readonly [string, string]>): boolean {
  const current = getLastPlayed(feedId);
  if (!current) return false;
  const hit = pairs.find(([from]) => from === current);
  if (!hit || hit[0] === hit[1]) return false;
  // Keeps the existing stamp: nothing about when it was played has changed.
  local.rawSet(LAST_PREFIX + feedId, hit[1]);
  return true;
}

/** Everything sync needs to read, copied so callers cannot mutate the live maps. */
export function progressSnapshot(): {
  prog: Record<string, number>;
  progAt: Record<string, number>;
  lastAt: Record<string, number>;
} {
  return { prog: { ...prog }, progAt: { ...progAt }, lastAt: { ...lastAt } };
}

/**
 * Apply a merged set from another device in one write.
 *
 * Additive on purpose: entries the merge did not mention are left alone. The
 * one deletion is `forget` — positions an explicit "mark unplayed" on some
 * device made obsolete — and only where the local stamp is no newer than that
 * mark, so a remote payload can never empty history it has nothing to say about.
 */
export function mergeProgress(
  entries: Record<string, { t: number; at: number }>,
  lastPlayed: Record<string, { ep: string; at: number }>,
  forget: Record<string, number> = {},
): void {
  for (const [id, entry] of Object.entries(entries)) {
    prog[id] = entry.t;
    progAt[id] = entry.at;
  }
  for (const [id, markedAt] of Object.entries(forget)) {
    if (prog[id] !== undefined && (progAt[id] ?? 0) <= markedAt) {
      delete prog[id];
      delete progAt[id];
    }
  }
  for (const [feedId, entry] of Object.entries(lastPlayed)) {
    if (local.rawGet(LAST_PREFIX + feedId) !== entry.ep) {
      local.rawSet(LAST_PREFIX + feedId, entry.ep);
    }
    lastAt[feedId] = entry.at;
  }
  saveProgressNow();
}
