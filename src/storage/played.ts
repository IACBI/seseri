/**
 * Whether an episode has been listened to.
 *
 * Until now this was derived and derived only: a row counted as listened when
 * its saved position passed 96% of its duration. That is right most of the
 * time and wrong in the two cases that matter. A feed that publishes no
 * `<itunes:duration>` has no percentage to compare against, so its episodes
 * could never read as finished. And there was no way to say so by hand — no
 * "I have heard this", no "I want to hear this again" — which on a 2000-episode
 * archive leaves the listener with no way to tell the two apart.
 *
 * So the derivation stays, and explicit answers override it:
 *
 *   explicitly unplayed  →  not played, until it is listened to again
 *   explicitly played    →  played, whatever the position says
 *   neither              →  position ≥ 96% of a known duration
 *
 * Both overrides are needed, and the second one especially. Clearing a position
 * cannot travel between devices on its own — `mergeProgress` is additive and
 * never deletes — so without a stamped "unplayed" entry the finished position
 * would come back on the next sync and the episode would mark itself played
 * again. It is the same tombstone argument the subscription list makes, for the
 * same reason.
 *
 * Storage: `pp_played` and `pp_played_rm`, both `episodeId → ms epoch`, beside
 * the existing keys rather than folded into `pp_prog` — which would invalidate
 * every backup file ever exported.
 *
 * Everything here takes the key from `historyKey`, and is also the way to read
 * and save a position: a show whose ids are only its own starts out with what an
 * older version left under the plain id.
 */

import {
  clearProgress,
  clearProgressFor,
  getProgress,
  mergeProgress,
  progressSnapshot,
  progressStamp,
  remapProgressIds,
  setProgress,
} from './progress';
import { plainId } from './history-key';
import { local, onOtherTabWrite } from './local';
import { signal } from '../state/signals';

/** Past this much of a known duration, an episode counts as heard. */
const LISTENED_PERCENT = 96;

/**
 * How long after an "unplayed" mark a position counts as a new listen. Marking
 * an episode during its credits must not be undone by the credits ending.
 */
const RELISTEN_AFTER_MS = 60_000;

const PLAYED_KEY = 'pp_played';
const UNPLAYED_KEY = 'pp_played_rm';

let played: Record<string, number> = {};
let unplayed: Record<string, number> = {};

/**
 * Bumped on every change so views can re-render. The map itself is not the
 * signal's value: it is mutated in place and read through `isPlayed`, and
 * copying thousands of entries on every mark would be the expensive part.
 */
export const playedRevision = signal(0);

function touch(): void {
  playedRevision.set(playedRevision() + 1);
}

function asStamps(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, at] of Object.entries(v as Record<string, unknown>)) {
    if (k && typeof at === 'number' && Number.isFinite(at)) out[k] = at;
  }
  return out;
}

export function loadPlayed(): void {
  played = asStamps(local.get<unknown>(PLAYED_KEY, {}));
  unplayed = asStamps(local.get<unknown>(UNPLAYED_KEY, {}));
  // An id in both maps is a state that cannot be read; the newer answer is the
  // one the listener gave last.
  for (const id of Object.keys(played)) {
    const off = unplayed[id];
    if (off === undefined) continue;
    if (off >= (played[id] ?? 0)) delete played[id];
    else delete unplayed[id];
  }
  touch();
}

onOtherTabWrite([PLAYED_KEY, UNPLAYED_KEY], loadPlayed);

function persist(): void {
  local.set(PLAYED_KEY, played);
  local.set(UNPLAYED_KEY, unplayed);
  touch();
}

const isKept = (key: string): boolean => key in played || key in unplayed || getProgress(key) > 0;

/** Where this episode's history is: under its key, or still under the plain id. */
function kept(key: string): string {
  const plain = plainId(key);
  return plain === undefined || isKept(key) ? key : plain;
}

/**
 * Give the episode its own copy before the first change to it. The old entry
 * stays: nothing says which show it was for, and another may still read it.
 */
function takeOver(key: string): void {
  const from = kept(key);
  if (from === key || !isKept(from)) return;
  const t = getProgress(from);
  if (t > 0) mergeProgress({ [key]: { t, at: progressStamp(from) } }, {});
  const heard = played[from];
  const notHeard = unplayed[from];
  if (heard !== undefined) played[key] = heard;
  if (notHeard !== undefined) unplayed[key] = notHeard;
  if (heard !== undefined || notHeard !== undefined) persist();
}

export function savedPosition(key: string): number {
  return getProgress(kept(key));
}

export function savePosition(key: string, seconds: number): void {
  takeOver(key);
  setProgress(key, seconds);
}

/**
 * True when the listener said so by hand and has not gone back to it since.
 *
 * Without the second half the mark was permanent: the episode could be heard
 * to the end again, weeks later, and still read as new with no progress shown.
 * A position that merely came back from another device keeps its older stamp.
 */
export function isExplicitlyUnplayed(key: string): boolean {
  const episodeId = kept(key);
  const markedAt = unplayed[episodeId];
  return markedAt !== undefined && progressStamp(episodeId) <= markedAt + RELISTEN_AFTER_MS;
}

/**
 * Has this episode been heard? `durationMs` is only consulted for the derived
 * case; pass 0 when the feed does not say and the answer rests on the
 * overrides alone.
 */
export function isPlayed(key: string, durationMs = 0): boolean {
  const episodeId = kept(key);
  if (isExplicitlyUnplayed(episodeId)) return false;
  if (played[episodeId] !== undefined) return true;
  if (durationMs <= 0) return false;
  const seconds = getProgress(episodeId);
  if (seconds <= 0) return false;
  return (seconds * 1000) / durationMs >= LISTENED_PERCENT / 100;
}

export function markPlayed(episodeId: string): void {
  if (!episodeId) return;
  takeOver(episodeId);
  delete unplayed[episodeId];
  played[episodeId] = Date.now();
  persist();
}

/**
 * Mark unheard, and forget the position with it — "play this again" means from
 * the start. The tombstone is what makes that survive a sync, since the
 * position itself will come back from any device that still has it.
 */
export function markUnplayed(episodeId: string): void {
  if (!episodeId) return;
  delete played[episodeId];
  unplayed[episodeId] = Date.now();
  clearProgressFor(episodeId);
  persist();
}

/** Flip the state and return what it became. */
export function togglePlayed(episodeId: string, durationMs = 0): boolean {
  const next = !isPlayed(episodeId, durationMs);
  if (next) markPlayed(episodeId);
  else markUnplayed(episodeId);
  return next;
}

/**
 * Auto-mark on reaching the end of an episode.
 *
 * Separate from `markPlayed` because it must not override a listener who has
 * just said "unplayed" — and because a feed with no duration has no other way
 * to ever be counted as finished.
 */
export function notePlaybackEnded(episodeId: string): void {
  if (!episodeId || isExplicitlyUnplayed(episodeId)) return;
  takeOver(episodeId);
  if (played[episodeId] !== undefined) return;
  delete unplayed[episodeId];
  played[episodeId] = Date.now();
  persist();
}

/** What sync reads. Copied so callers cannot mutate the live maps. */
export function playedSnapshot(): {
  played: Record<string, number>;
  unplayed: Record<string, number>;
} {
  return { played: { ...played }, unplayed: { ...unplayed } };
}

/**
 * Apply a merged set, keeping the merge's own stamps — not `persist`'s
 * `Date.now()`, which would restamp the other device's history as if it had
 * happened here and make this device win every later conflict.
 */
export function setPlayedStamped(
  nextPlayed: Record<string, number>,
  nextUnplayed: Record<string, number>,
): void {
  played = asStamps(nextPlayed);
  unplayed = asStamps(nextUnplayed);
  persist();
}

export function clearPlayed(): void {
  played = {};
  unplayed = {};
  persist();
}

/**
 * "Clear all progress": every position and every mark.
 *
 * On a paired device each episode it knew about is left marked unplayed. The
 * merge is a union, so a plain deletion was undone by the next sync, which put
 * the whole history back from the stored copy. The marks are the tombstones
 * that already exist for this, and older versions of the app honour them too.
 */
export function clearHistory(paired: boolean): void {
  const known = paired
    ? [...Object.keys(progressSnapshot().prog), ...Object.keys(played), ...Object.keys(unplayed)]
    : [];
  clearProgress();
  clearPlayed();
  if (!known.length) return;
  const now = Date.now();
  unplayed = Object.fromEntries(known.map((id) => [id, now]));
  persist();
}

/** Move positions and marks to new keys. Returns how many positions moved. */
export function remapHistory(pairs: ReadonlyArray<readonly [string, string]>): number {
  // What the destination had under its plain id takes part in the comparison.
  for (const [from, to] of pairs) if (from !== to && isKept(from)) takeOver(to);
  const moved = remapProgressIds(pairs);
  remapPlayedIds(pairs);
  return moved;
}

/**
 * Move marks from one episode id to another, for the Apple→RSS archive switch
 * (see `remapProgressIds`). When both ids carry one, the later answer stays.
 */
function remapPlayedIds(pairs: ReadonlyArray<readonly [string, string]>): number {
  let moved = 0;
  for (const [from, to] of pairs) {
    if (from === to) continue;
    const heard = played[from];
    const at = heard ?? unplayed[from];
    if (at === undefined) continue;
    if (at > Math.max(played[to] ?? 0, unplayed[to] ?? 0)) {
      delete played[to];
      delete unplayed[to];
      (heard !== undefined ? played : unplayed)[to] = at;
    }
    delete played[from];
    delete unplayed[from];
    moved++;
  }
  if (moved) persist();
  return moved;
}
