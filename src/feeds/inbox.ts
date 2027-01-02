/**
 * What is new in the shows you follow.
 *
 * Subscriptions used to refresh only when you opened one, which made the
 * feature half a feature: the app could tell you what you were subscribed to
 * but never that anything had happened. There was no answer anywhere to "what
 * came out since I last looked" — the one question a listener actually opens a
 * podcast app with.
 *
 * The sweep runs on app open, not in the background. Periodic Background Sync
 * exists but is Chromium-only, needs an installed PWA and a permission
 * prompt — a lot of surface for a partial answer — while a sweep on open works
 * on every platform the app ships to. It is deliberately cheap:
 *
 *   - A feed checked within `CHECK_EVERY_MS` is skipped.
 *   - `CONCURRENCY` requests at a time, so a 50-show library does not open 50
 *     sockets on a phone.
 *   - It goes through `resolveFeed`, so the Worker's edge cache absorbs most of
 *     it and the feed cache is warm by the time the listener taps the show.
 *
 * A newly subscribed feed records where it starts and announces nothing: a
 * 600-episode archive arriving as 600 "new episodes" is not news, it is a wall.
 */

import type { Episode, FeedRequest, ResolvedFeed, Subscription } from './types';
import { onEpisodeRemap } from './archive';
import { requestFromFeedId } from './feed-id';
import { t } from '../i18n';
import { chronological } from './order';
import { workerBusyMs } from './proxy-chain';
import { resolveFeed } from './resolve';
import { getCachedFeed, putCachedFeed } from '../storage/db';
import { refreshSubscription, subscriptions } from '../storage/subscriptions';
import { historyKey } from '../storage/history-key';
import { isPlayed } from '../storage/played';
import { local, onOtherTabWrite } from '../storage/local';
import { settings } from '../state/settings';
import { signal } from '../state/signals';
import { transferAllowed } from '../player/connection';
import { startDownload } from '../player/download-jobs';

/** One unheard episode that appeared since this device last looked. */
export interface InboxItem {
  feedId: string;
  trackId: string;
  title: string;
  feedName: string;
  /** Release date as the feed states it; '' when it does not. */
  releaseDate: string;
  /** Duration in ms, for the row and for the played derivation. */
  trackTimeMillis: number;
  /** Episode or show artwork, whichever the feed gave. */
  art: string;
  /** When this device first saw it. */
  foundAt: number;
}

/** Where each feed was up to at the last check. */
interface SeenMark {
  /** Last check, ms epoch. */
  at: number;
  /** Newest episode id at that moment. */
  newest: string;
}

const INBOX_KEY = 'pp_inbox';
const SEEN_KEY = 'pp_feed_seen';

/** Beyond this the list stops being a list of news. Oldest finds go first. */
const MAX_INBOX = 200;

/** A feed checked more recently than this is left alone. */
export const CHECK_EVERY_MS = 30 * 60 * 1000;

/** Feeds fetched at once. Small on purpose — phones, and other people's hosts. */
const CONCURRENCY = 3;

/**
 * Longest one feed may hold a sweep up. Nothing below `resolveFeed` bounds a
 * direct request, so a connection that goes quiet half-way would otherwise keep
 * `sweeping` set for the rest of the session: "Checking…" for good, and no
 * later sweep ever allowed to start.
 */
const FEED_DEADLINE_MS = 30_000;

export const inbox = signal<InboxItem[]>([]);

let seen: Record<string, SeenMark> = {};
/** The sweep in progress, if any, and whether it ignores the per-feed interval. */
let running: { promise: Promise<SweepResult>; force: boolean } | null = null;

function asSeen(v: unknown): Record<string, SeenMark> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, SeenMark> = {};
  for (const [id, mark] of Object.entries(v as Record<string, unknown>)) {
    if (!id || !mark || typeof mark !== 'object') continue;
    const m = mark as Partial<SeenMark>;
    if (typeof m.at !== 'number' || !Number.isFinite(m.at)) continue;
    out[id] = { at: m.at, newest: typeof m.newest === 'string' ? m.newest : '' };
  }
  return out;
}

/** Reject what does not fit, never throw — the same contract as `loadQueue`. */
function asItems(v: unknown): InboxItem[] {
  if (!Array.isArray(v)) return [];
  const out: InboxItem[] = [];
  const keys = new Set<string>();
  for (const row of v) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const r = row as Partial<InboxItem>;
    if (typeof r.feedId !== 'string' || typeof r.trackId !== 'string') continue;
    if (!r.feedId || !r.trackId) continue;
    const key = r.feedId + '\u0000' + r.trackId;
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({
      feedId: r.feedId,
      trackId: r.trackId,
      title: typeof r.title === 'string' ? r.title : '',
      feedName: typeof r.feedName === 'string' ? r.feedName : '',
      releaseDate: typeof r.releaseDate === 'string' ? r.releaseDate : '',
      trackTimeMillis: typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : 0,
      art: typeof r.art === 'string' ? r.art : '',
      foundAt: typeof r.foundAt === 'number' ? r.foundAt : 0,
    });
  }
  return out;
}

export function loadInbox(): void {
  inbox.set(asItems(local.get<unknown>(INBOX_KEY, [])));
  seen = asSeen(local.get<unknown>(SEEN_KEY, {}));
}

onOtherTabWrite([INBOX_KEY], () => inbox.set(asItems(local.get<unknown>(INBOX_KEY, []))));

// Merged rather than replaced: a sweep running here has marks not stored yet.
onOtherTabWrite([SEEN_KEY], () => {
  if (local.rawGet(SEEN_KEY) === null) seen = {}; // wiped there
  for (const [id, mark] of Object.entries(asSeen(local.get<unknown>(SEEN_KEY, {})))) {
    if (mark.at > (seen[id]?.at ?? 0)) seen[id] = mark;
  }
});

/** The archive switch renames a show's episodes; what was found moves with them. */
onEpisodeRemap((feedId, pairs) => {
  const to = new Map(pairs);
  const mark = seen[feedId];
  const newest = mark && to.get(mark.newest);
  if (mark && newest) {
    seen[feedId] = { ...mark, newest };
    persistSeen();
  }
  if (inbox().some((i) => i.feedId === feedId && to.has(i.trackId))) {
    persistInbox(
      asItems(
        inbox().map((i) =>
          i.feedId === feedId ? { ...i, trackId: to.get(i.trackId) ?? i.trackId } : i,
        ),
      ),
    );
  }
});

/**
 * A show that is no longer followed takes its news with it, and the mark of
 * where it was up to: followed again months later, it would otherwise announce
 * everything in between.
 */
let followed = new Set<string>();
/**
 * Tells, from now on, which shows have been unfollowed since. Work that takes a
 * while must not bring back a show that was let go in the middle of it.
 */
function unfollowedSince(): (feedId: string) => boolean {
  const then = followed;
  return (feedId) => then.has(feedId) && !followed.has(feedId);
}
subscriptions.subscribe((subs) => {
  const now = new Set(subs.map((s) => String(s.id)));
  const dropped = new Set([...followed].filter((id) => !now.has(id)));
  followed = now;
  if (!dropped.size) return;
  if (inbox().some((i) => dropped.has(i.feedId))) {
    persistInbox(inbox().filter((i) => !dropped.has(i.feedId)));
  }
  const marked = [...dropped].filter((id) => id in seen);
  for (const id of marked) delete seen[id];
  if (marked.length) persistSeen();
});

function persistInbox(list: InboxItem[]): void {
  inbox.set(list);
  local.set(INBOX_KEY, list);
}

function persistSeen(): void {
  local.set(SEEN_KEY, seen);
}

/**
 * What the badge and the Home rail show: unheard finds, newest first. Within
 * one sweep that is the order they are stored in, so the sort leaves ties alone.
 *
 * Filtered through `isPlayed` rather than pruned on play, which is what makes
 * this work across devices without syncing the inbox itself — the played marks
 * already travel, so an episode heard on the PC is not news on the phone.
 */
export function pendingInbox(): InboxItem[] {
  return inbox()
    .filter((i) => !isPlayed(historyKey(i.trackId, i.feedId), i.trackTimeMillis))
    .sort((a, b) => b.foundAt - a.foundAt);
}

export function dismissInboxItem(feedId: string, trackId: string): void {
  persistInbox(inbox().filter((i) => !(i.feedId === feedId && i.trackId === trackId)));
}

export function clearInbox(): void {
  persistInbox([]);
}

/**
 * Episodes in `list` that are newer than the recorded mark.
 *
 * Index first: finding the previously-newest id and taking everything after it
 * is exact, and survives a feed that re-dates or re-titles its back catalogue.
 * Dates are the fallback for when that id is gone — a feed that rotates its
 * window, or one whose ids changed with the Apple→RSS archive switch.
 */
export function newSince(list: readonly Episode[], mark: SeenMark): Episode[] {
  if (!list.length) return [];
  const at = mark.newest ? list.findIndex((e) => String(e.trackId) === mark.newest) : -1;
  if (at >= 0) return list.slice(at + 1);
  return list.filter((e) => {
    if (!e.releaseDate) return false;
    const t = Date.parse(e.releaseDate);
    return Number.isFinite(t) && t > mark.at;
  });
}

/**
 * Newest first across shows, from finds listed oldest first within each show.
 * Equal dates keep the order of the shows, and within one its own order; an
 * undated episode comes last.
 */
function newestFirst<T extends { feedId: string }>(
  finds: readonly T[],
  released: (find: T) => string,
): T[] {
  const shows = new Map<string, T[]>();
  for (const find of finds) {
    const show = shows.get(find.feedId);
    if (show) show.push(find);
    else shows.set(find.feedId, [find]);
  }
  return [...shows.values()]
    .flatMap((show) => show.reverse())
    .map((find) => ({ find, at: Date.parse(released(find)) || 0 }))
    .sort((a, b) => b.at - a.at)
    .map((k) => k.find);
}

export interface SweepResult {
  checked: number;
  skipped: number;
  found: number;
  failed: number;
}

/**
 * What "check now" reports. "Nothing new" used to be said for a sweep that
 * could not reach a single feed — offline, say — which is a claim about the
 * shows the app never got to look at.
 */
export function sweepMessage(r: SweepResult): [string, 'info' | 'error'] {
  const unreachable = r.failed ? t('toast_check_failed', r.failed) : '';
  if (r.found)
    return [t('toast_new_found', r.found) + (unreachable ? ' · ' + unreachable : ''), 'info'];
  if (r.failed && !r.checked) return [unreachable, 'error'];
  return [t('toast_no_new') + (unreachable ? ' · ' + unreachable : ''), 'info'];
}

/**
 * Download what the sweep just found.
 *
 * Capped per sweep: a show that publishes daily and has not been opened for a
 * month would otherwise start thirty transfers at once on the first launch
 * after a holiday. The newest are the ones a listener wants first (of a serial,
 * the earliest), and the rest are one tap away in the list.
 */
const AUTO_DOWNLOAD_PER_SWEEP = 5;

/** Automatic downloads, one batch after another. */
let autoDownloads: Promise<void> = Promise.resolve();

/** Test seam: resolves once the downloads the sweeps so far asked for are over. */
export const autoDownloadsSettled = (): Promise<void> => autoDownloads;

async function autoDownload(
  found: ReadonlyArray<{ ep: Episode; feedId: string }>,
  unfollowed: (feedId: string) => boolean,
): Promise<void> {
  const policy = settings().autoDownload;
  if (policy === 'never' || !found.length) return;
  if (!transferAllowed(policy)) return;
  const wanted = newestFirst(found, (f) => f.ep.releaseDate).slice(0, AUTO_DOWNLOAD_PER_SWEEP);
  for (const show of new Set(wanted.map((f) => f.feedId))) {
    // A serial is heard from the start: its share of the five is its earliest
    // finds. The sweep itself does not ask for the show type, the cache has it.
    const cached = await getCachedFeed(show).catch(() => undefined);
    if (!cached?.feed.serial) continue;
    const inOrder = found.filter((f) => f.feedId === show).values();
    wanted.forEach((f, i) => {
      if (f.feedId === show) wanted[i] = inOrder.next().value ?? f;
    });
  }
  for (const { ep, feedId } of wanted) {
    if (unfollowed(feedId)) continue;
    // Sequential on purpose: these are tens of megabytes each, and the point is
    // to have them by the time the listener looks, not to saturate the radio.
    await startDownload(ep, feedId).catch(() => undefined);
  }
}

/**
 * Cache a sweep's answer without losing what opening the show learned.
 *
 * The sweep skips the description and show type (see `showExtras`), and the
 * cached copy is what a show paints first when opened — so writing its answer
 * as is would turn a serial back into newest-first until the network caught up.
 */
async function keepExtrasAndCache(resolved: ResolvedFeed): Promise<void> {
  if (resolved.about === undefined || resolved.serial === undefined) {
    const prior = (await getCachedFeed(resolved.meta.id).catch(() => null))?.feed;
    if (resolved.about === undefined && prior?.about)
      resolved = { ...resolved, about: prior.about };
    if (resolved.serial === undefined && prior?.serial) resolved = { ...resolved, serial: true };
  }
  await putCachedFeed(resolved);
}

/**
 * Check one feed. Returns the items it added, or null when the feed could not
 * be read at all.
 *
 * Never throws. A feed host that is down, a feed that no longer parses and a
 * proxy configuration that cannot reach it all mean "nothing new from this
 * one" — but they are counted as failures rather than as checks, so "nothing
 * new" is not reported for a sweep that could not look.
 */
async function checkFeed(
  sub: Subscription,
  now: number,
  unfollowed: (feedId: string) => boolean,
): Promise<InboxItem[] | null> {
  // A subscription's id IS its feed id (see feeds/feed-id.ts); the request is
  // the round trip back to something fetchable, and null for a retired source.
  const feedId = String(sub.id);
  const req: FeedRequest | null = requestFromFeedId(feedId);
  if (!req) return [];

  let episodes: Episode[];
  let feedName = sub.name;
  let feedArt = sub.art;
  const ctrl = new AbortController();
  const deadline = setTimeout(() => ctrl.abort(), FEED_DEADLINE_MS);
  try {
    const resolved = await resolveFeed(req, { signal: ctrl.signal, showExtras: false });
    episodes = resolved.episodes;
    feedName = resolved.meta.name || feedName;
    feedArt = resolved.meta.art || feedArt;
    void keepExtrasAndCache(resolved);
    // Subscriptions made before the feed address was kept learn it here, on
    // the first sweep, without the listener having to open each show.
    refreshSubscription(resolved.meta);
  } catch {
    return null;
  } finally {
    clearTimeout(deadline);
  }
  if (!episodes.length || unfollowed(feedId)) return [];

  // An episode dated ahead of now (a typo in the year, a scheduled release)
  // would stay "the newest" and hide everything published until that day. It
  // counts from its date on.
  const ordered = chronological(episodes).filter((e) => !(Date.parse(e.releaseDate) > now));
  const newest = String(ordered[ordered.length - 1]?.trackId ?? '');
  const mark = seen[feedId];

  // First sight of this feed: remember where it starts, announce nothing.
  if (!mark) {
    seen[feedId] = { at: now, newest };
    return [];
  }

  const fresh = newSince(ordered, mark);
  seen[feedId] = { at: now, newest };

  // Kept beside the items so `autoDownload` has the enclosure URL without
  // having to look the episode up again.
  for (const ep of fresh) foundEpisodes.push({ ep, feedId });

  return fresh.map((ep) => ({
    feedId,
    trackId: String(ep.trackId),
    title: ep.trackName || '',
    feedName,
    releaseDate: ep.releaseDate,
    trackTimeMillis: ep.trackTimeMillis,
    art: ep.art || feedArt,
    foundAt: now,
  }));
}

/** Episodes this sweep found, in the order they were found. */
let foundEpisodes: Array<{ ep: Episode; feedId: string }> = [];

/**
 * Sweep the subscriptions.
 *
 * `force` ignores the per-feed interval — the pull-to-refresh case. One sweep
 * at a time: two overlapping sweeps would each see the other's un-persisted
 * marks as absent and announce the same episodes twice.
 *
 * A caller that arrives mid-sweep is never answered with an empty result: that
 * is indistinguishable from "looked and found nothing", and "check now" used to
 * report exactly that for a sweep it had merely collided with. It shares the
 * running sweep when that one already does what was asked. A forced call behind
 * an interval-throttled sweep waits for it and then makes its own forced pass —
 * the throttled one skipped the feeds the listener wanted looked at — keeping
 * what the first pass announced, so the toast describes everything found.
 */
export function sweepSubscriptions(
  subs: readonly Subscription[],
  opts: { force?: boolean; now?: number } = {},
): Promise<SweepResult> {
  const force = opts.force ?? false;
  if (!subs.length) return Promise.resolve({ checked: 0, skipped: 0, found: 0, failed: 0 });

  if (running) {
    if (!force || running.force) return running.promise;
    const unfollowed = unfollowedSince();
    return running.promise.then(
      (first) =>
        // Less what was unfollowed while this waited its turn.
        sweepSubscriptions(
          subs.filter((s) => !unfollowed(String(s.id))),
          opts,
        ).then((second) => ({
          ...second,
          found: first.found + second.found,
        })),
      () => sweepSubscriptions(subs, opts),
    );
  }

  const promise = runSweep(subs, force, opts.now ?? Date.now()).finally(() => {
    running = null;
  });
  running = { promise, force };
  return promise;
}

async function runSweep(
  subs: readonly Subscription[],
  force: boolean,
  now: number,
): Promise<SweepResult> {
  const result: SweepResult = { checked: 0, skipped: 0, found: 0, failed: 0 };
  foundEpisodes = [];
  const unfollowed = unfollowedSince();
  try {
    const due = subs.filter((s) => {
      const feedId = String(s.id);
      // A `yt:` leftover cannot be fetched at all; skipping it here keeps it
      // out of the failure count, where it would look like a broken feed.
      if (!requestFromFeedId(feedId)) return false;
      const mark = seen[feedId];
      if (force || !mark) return true;
      const fresh = now - mark.at < CHECK_EVERY_MS;
      if (fresh) result.skipped++;
      return !fresh;
    });

    const found: InboxItem[] = [];
    // Lanes over one queue rather than batches: a batch waits for its slowest
    // feed. Results keep the subscription order whichever finishes first.
    const settled: Array<InboxItem[] | null> = [];
    const queue = due.entries();
    const lane = async (): Promise<void> => {
      // A long list of shows spends the Worker's budget for the minute, and the
      // rest of it used to be reported as unreachable.
      const workerReady = async (): Promise<boolean> => {
        const pause = workerBusyMs();
        if (pause) await new Promise((done) => setTimeout(done, pause));
        return pause > 0;
      };
      for (const [i, sub] of queue) {
        if (workerBusyMs()) await workerReady(); // another lane was told to wait
        let items = await checkFeed(sub, now, unfollowed);
        if (!items && (await workerReady())) items = await checkFeed(sub, now, unfollowed);
        settled[i] = items;
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, lane));
    for (const items of settled) {
      if (items === null) result.failed++;
      else {
        result.checked++;
        found.push(...items.filter((item) => !unfollowed(item.feedId)));
      }
    }

    if (found.length) {
      const have = new Set(inbox().map((i) => i.feedId + '\u0000' + i.trackId));
      const added = found.filter((i) => !have.has(i.feedId + '\u0000' + i.trackId));
      result.found = added.length;
      if (added.length) {
        // Newest first, then trimmed: an overflowing list should lose the
        // oldest news rather than refuse the newest.
        const news = newestFirst(added, (i) => i.releaseDate);
        const next = [...news, ...inbox()].slice(0, MAX_INBOX);
        persistInbox(next);
      }
    }
    persistSeen();
    // After the marks are written: a download that fails must not make the
    // sweep announce the same episodes again next time. And not waited for: the
    // sweep has its answer, and "Checking…" stayed up for as long as tens of
    // megabytes took to arrive.
    const batch = foundEpisodes;
    autoDownloads = autoDownloads.then(() => autoDownload(batch, unfollowed));
    return result;
  } finally {
    foundEpisodes = [];
  }
}

/**
 * Show the count on the app icon.
 *
 * Installed PWAs and the Tauri shell both surface it; a browser tab quietly
 * ignores it, which is why this is a one-line best-effort rather than a
 * capability the UI branches on.
 */
export function applyAppBadge(count: number): void {
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  try {
    if (count > 0) void nav.setAppBadge?.(count)?.catch(() => undefined);
    else void nav.clearAppBadge?.()?.catch(() => undefined);
  } catch {
    /* unsupported */
  }
}
