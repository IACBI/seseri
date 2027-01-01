import { loadSettings } from '../state/settings';
import { local } from './local';
import { lastPlayedPointers, loadProgress, pointerWrites } from './progress';
import { sanitizeSubscriptions } from './subscriptions';
import { sanitizeQueue } from '../state/queue';

/**
 * The JSON backup: which keys it carries, and how a file is written back.
 *
 * Extracted from the settings view so the sidecar rule below is reachable from
 * a test. It is the one part of the backup that can corrupt *another* device's
 * data, which makes it the part most worth pinning down.
 */

const isMap = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v);

const isStamp = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/** A map that is empty, or has at least one entry its store would keep. */
const isMapOf =
  (keeps: (v: unknown) => boolean) =>
  (v: unknown): boolean => {
    if (!isMap(v)) return false;
    const values = Object.values(v as object);
    return !values.length || values.some(keeps);
  };

/** A list that is empty, or has at least one entry its store would keep. */
const isListFor =
  (sanitize: (raw: unknown) => unknown[]) =>
  (v: unknown): boolean =>
    Array.isArray(v) && (v.length === 0 || sanitize(v).length > 0);

/**
 * Keys the backup round-trips, each with the shape it has to arrive in. The
 * queue joined them when it gained its own store; the sidecars joined when sync
 * gained timestamps. `pp_sort_auto` says that an "oldest first" default was
 * chosen rather than inherited (see `loadSettings`).
 *
 * `pp_sync` is excluded on purpose: the pairing code is the credential for the
 * whole sync row, and a backup file gets mailed around and dropped in cloud
 * storage.
 */
const SHAPES = {
  pp_settings: isMap,
  pp_sort_auto: (v: unknown) => typeof v === 'boolean',
  pp_favs: isListFor(sanitizeSubscriptions),
  pp_prog: isMapOf(isStamp),
  pp_prog_at: isMapOf(isStamp),
  pp_queue: isListFor(sanitizeQueue),
  pp_last_at: isMapOf(isStamp),
  pp_subs_at: isMapOf(isStamp),
  pp_subs_rm: isMapOf(isStamp),
  pp_queue_at: (v: unknown) => typeof v === 'number',
  pp_played: isMapOf(isStamp),
  pp_played_rm: isMapOf(isStamp),
  pp_feed_speed: isMapOf(isStamp),
  pp_feed_trim: isMapOf((v) => isMap(v) && Object.values(v as object).some(isStamp)),
} as const satisfies Record<string, (v: unknown) => boolean>;

export const BACKUP_KEYS = Object.keys(SHAPES) as ReadonlyArray<keyof typeof SHAPES>;

/**
 * Where the file keeps the last-played pointers. In storage they are one
 * `pp_last_<feedId>` key per feed, so they cannot be listed above.
 */
const POINTERS_FIELD = 'lastPlayed';

/**
 * Sidecars that carry a timestamp for the value they sit beside. If a restored
 * file supplies the value but not its stamp, the stamp on disk belongs to data
 * that no longer exists and has to go with it.
 */
const SIDECARS: ReadonlyArray<readonly [value: string, stamp: string]> = [
  ['pp_prog', 'pp_prog_at'],
  ['pp_favs', 'pp_last_at'],
  ['pp_favs', 'pp_subs_at'],
  ['pp_favs', 'pp_subs_rm'],
  ['pp_queue', 'pp_queue_at'],
  // `pp_played` IS its own stamp map (id → when), so the pair here exists only
  // to tie the tombstones to it: a file with the marks but not the tombstones
  // would resurrect episodes the listener had reset.
  ['pp_played', 'pp_played_rm'],
];

export function exportBackup(): string {
  const dump: Record<string, unknown> = { exportedAt: new Date().toISOString() };
  for (const key of BACKUP_KEYS) dump[key] = local.get(key, null);
  dump[POINTERS_FIELD] = lastPlayedPointers();
  return JSON.stringify(dump, null, 2);
}

/** The file's contents, or null when it is not a backup this app can use. */
function readBackup(text: string): Record<string, unknown> | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isMap(data)) return null;
  const dump = data as Record<string, unknown>;

  let known = false;
  for (const key of BACKUP_KEYS) {
    const value = dump[key];
    if (value === undefined || value === null) continue;
    // The loaders drop what does not fit, so a list that arrived as a string
    // would load as no subscriptions at all, in place of the ones it replaced,
    // and a map of nothing but broken positions as no history.
    if (!SHAPES[key](value)) return null;
    known = true;
  }
  const pointers = dump[POINTERS_FIELD];
  if (isMap(pointers) && Object.keys(pointers as object).length) {
    if (![...pointerWrites(pointers as object)].some(([, raw]) => raw !== null)) return null;
  }
  // A file with none of the keys is somebody else's JSON, not a backup.
  return known ? dump : null;
}

/** Whether `text` is a backup, for telling a wrong file from a failed restore. */
export function isBackup(text: string): boolean {
  return readBackup(text) !== null;
}

/**
 * Restore a backup. There was an export button and no import, which makes the
 * export not a backup at all — nothing could ever be recovered from it.
 *
 * Written straight to the same localStorage keys, after which the caller
 * reloads. The containers are checked here, and every loader (`loadSettings`,
 * `loadSubscriptions`, `loadProgress`, `loadQueue`) validates the entries in
 * them on the way in. All of it is written or none of it: false means the file
 * was refused or did not fit, and that storage is as it was.
 */
export function restoreBackup(text: string): boolean {
  const dump = readBackup(text);
  if (!dump) return false;

  const pointers = dump[POINTERS_FIELD];
  const hasPointers = isMap(pointers);
  // Files from before the pointers travelled still carry their stamps, which
  // would then sit beside whatever this device last played.
  if (!hasPointers) delete dump['pp_last_at'];

  const writes = new Map<string, string | null>();
  for (const key of BACKUP_KEYS) {
    const value = dump[key];
    if (value !== undefined && value !== null) writes.set(key, JSON.stringify(value));
  }
  if (hasPointers) for (const [key, raw] of pointerWrites(pointers as object)) writes.set(key, raw);

  /**
   * A backup taken before sync existed has no sidecars, and the loop above
   * skips absent keys. Leaving the current ones in place would stamp the
   * restored (old) positions as freshly written, and on the next merge they
   * would beat the genuinely newer data on the *other* device — where nobody
   * restored anything and nothing looks wrong.
   */
  // An export writes `null` for a key it did not have, which means the same.
  for (const [value, stamp] of SIDECARS) {
    if (dump[value] != null && dump[stamp] == null) writes.set(stamp, null);
  }
  if (!local.writeAll([...writes])) return false;

  /**
   * The reload that follows fires `beforeunload` and `pagehide`, and those
   * write the in-memory settings and positions back (`persistAndPush` in
   * app.ts). Re-reading them here is what stops that write from putting the
   * pre-restore copy over the file that was just restored. The other stores are
   * only written when something changes them, so storage is already the truth.
   */
  loadSettings();
  loadProgress();
  return true;
}
