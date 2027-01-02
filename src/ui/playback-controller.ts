/**
 * Playback controller — the seam between BROWSING a feed and PLAYING an
 * episode. These were one object until they were split: a single `session`
 * meant both "the feed on screen" and "the thing playing", so every navigation
 * reached into the live transport. Opening any feed called `embedStop()`,
 * `clearQueue()` and then `audio.load()` for that feed's last-played episode —
 * which stops whatever is playing even with `autoplay: false`.
 *
 * The split:
 *   - `session`  (here)                — the browsed feed: list, sort, filter,
 *                                        downloads, status. Never touches audio.
 *   - `playing`  (player/session.ts)   — the loaded episode and the feed it
 *                                        belongs to. Written only by playEpisode
 *                                        and friends; owns prev/next/auto-next.
 *
 * `session.currentIndex` / `currentTrackId` are derived: they point at the
 * playing episode's row only while the browsed feed IS the playing feed, so the
 * list can still highlight it without owning it.
 */

import type { Episode, FeedMeta, FeedRequest, ResolvedFeed } from '../feeds/types';
import { signal, type Signal } from '../state/signals';
import { resolveFeed } from '../feeds/resolve';
import { feedIdOf, requestFromFeedId } from '../feeds/feed-id';
import { buildEpisodeRemap } from '../feeds/archive';
import { chronological } from '../feeds/order';
import { t, currentLang } from '../i18n';
import { httpsOnly } from '../lib/safe';
import {
  audio,
  onEngine,
  pbCurrent,
  pbDuration,
  pbPause,
  pbPaused,
  pbSeekTo,
} from '../player/engine';
import {
  initRecovery,
  noteUserIntent,
  requestPlay,
  resetRecovery,
  userWantsPlayback,
} from '../player/recovery';
import { initPrefetch, prefetchEpisode } from '../player/prefetch';
import { downloadEpisode } from '../player/downloads';
import {
  discardPrefetched,
  downloadsRevision,
  episodeIdOf,
  isDownloaded,
  offlineAudioUrl,
  ownedBy,
  removeDownload,
} from '../player/offline';
import {
  cancelDownload,
  downloadJobs,
  isDownloading,
  startDownload,
} from '../player/download-jobs';
import {
  getCachedFeed,
  getResume,
  putCachedFeed,
  putResume,
  listDownloads,
  type DownloadRecord,
} from '../storage/db';
import { historyKey } from '../storage/history-key';
import {
  isPlayed,
  notePlaybackEnded,
  playedRevision,
  savedPosition,
  savePosition,
  togglePlayed as togglePlayedMark,
} from '../storage/played';
import {
  clearMediaMetadata,
  setMediaMetadata,
  setMediaPosition,
  setPlaybackState,
} from '../player/media-session';
import { getLastPlayed, setLastPlayed } from '../storage/progress';
import { playing, nowPlayingLabel, type PlayingSession } from '../player/session';
import {
  enqueue,
  queue,
  queuePosition,
  removeFromQueue,
  type QueueItem,
} from '../state/queue';
import { settings, type Settings, type SortDir } from '../state/settings';
import { feedSpeedRevision, speedFor } from '../state/feed-speed';
import {
  crossedOutro,
  MIN_BODY_SEC,
  startPastIntro,
  trimFor,
  type FeedTrim,
} from '../state/feed-trim';
import { refreshSubscription, subscriptions } from '../storage/subscriptions';
import { consumeSleepAtEpisodeEnd } from '../player/sleep-timer';
import { PRIVATE_FEED_ERROR } from '../feeds/credential-url';
import { API_BASE, PROXIES_DISABLED_ERROR } from '../feeds/proxy-chain';
import { errorText } from './error-text';
import { shortcutsApply } from './shortcuts';
import { toast } from './toast';

/**
 * Below this, a position is noise rather than progress: it is not saved, not
 * resumed to, and a listener who has passed it is under way rather than
 * resuming.
 */
const RESUME_FLOOR_SEC = 5;

/** How long the queue waits for one show's feed before it tries the next. */
const QUEUE_FEED_MS = 25_000;

/** The position saved when the outro skip fires can trail the outro by this much. */
const OUTRO_SLACK_SEC = 5;

/**
 * True for the position the outro skip leaves behind. On an episode already
 * marked heard, that is where it finished rather than a place to resume from: playing
 * it again would play only the credits.
 */
function finishedAtOutro(saved: number, duration: number, trim: FeedTrim): boolean {
  if (!trim.outro || duration < trim.intro + trim.outro + MIN_BODY_SEC) return false;
  return saved >= duration - trim.outro - OUTRO_SLACK_SEC;
}

export interface PlaybackStatus {
  kind: 'idle' | 'loading' | 'ok' | 'error';
  /** Human-readable, already translated. */
  message: string;
}

/**
 * What the episode list is narrowed to.
 *
 * The archive switch turned a 41-row list into a 2676-row one, and a text box
 * is not a way to navigate that. These are the three questions a listener
 * actually has about a long archive: what have I not heard, what did I start,
 * and what do I already have on the device.
 */
export type EpisodeFilter = 'all' | 'unplayed' | 'inprogress' | 'downloaded';

export const EPISODE_FILTERS: readonly EpisodeFilter[] = [
  'all',
  'unplayed',
  'inprogress',
  'downloaded',
];

export interface PlaybackSession {
  meta: FeedMeta | null;
  /** The request that produced this session (null before the first feed). */
  req: FeedRequest | null;
  /** All episodes, in the current sort order. */
  episodes: Episode[];
  /** Episodes after sort + text + state filter — indexes below point into this. */
  filtered: Episode[];
  /** Index of the PLAYING episode in `filtered`, -1 when it is another feed's. */
  currentIndex: number;
  currentTrackId: string | null;
  /** True when the list is only part of the show's archive. */
  limited: boolean;
  /** Episodes the source says exist in total, when it says. */
  total?: number;
  /** The show's own description, raw; '' when the feed gave none. */
  about: string;
  sortAsc: boolean;
  filter: string;
  /** Which state filter the list is narrowed to. */
  mode: EpisodeFilter;
  /** How many episodes the state filter is hiding (0 when showing all). */
  hiddenByMode: number;
  downloadedIds: ReadonlySet<string>;
  status: PlaybackStatus;
}

export interface PlaybackController {
  /** Reactive browse snapshot — the feed views subscribe and render from this. */
  readonly session: Signal<PlaybackSession>;
  /** Reactive playing snapshot — the transport surfaces render from this. */
  readonly playing: Signal<PlayingSession | null>;
  /** Load a feed for browsing (SWR). Never interrupts playback. */
  openFeed(req: FeedRequest): void;
  /**
   * Explicit "continue where I left off": loads (without playing) the next
   * opened feed's last-played episode. Browsing deliberately no longer does
   * this on its own — call it from the Home continue rail and the resume
   * shortcut, the two places the user actually asked to resume.
   */
  resumeLastPlayed(): void;
  /**
   * Open a feed and start one particular episode as soon as its list paints.
   *
   * The "new episodes" rail and an `?ep=` deep link both mean "this one", and
   * neither can address an episode by index: the index depends on the sort
   * order and the filters, which are decided after the feed loads.
   */
  openAndPlay(req: FeedRequest, trackId: string, opts?: { autoplay?: boolean; at?: number }): void;
  /** Retry the last failed openFeed. */
  retry(): void;
  /** Load + (optionally) play an episode by its index in `filtered`. */
  playEpisode(idx: number, autoplay?: boolean): void;
  next(): void;
  prev(): void;
  togglePlay(): void;
  seekRel(seconds: number): void;
  toggleSort(): void;
  setFilter(q: string): void;
  /** Narrow the list to unheard / started / downloaded episodes, or to all. */
  setFilterMode(mode: EpisodeFilter): void;
  /** Flip "heard" for an episode by its index in `filtered`. */
  togglePlayed(idx: number): void;
  /** Add/remove an episode (by `filtered` index) from the up-next queue. */
  toggleQueued(idx: number): void;
  /**
   * Download an episode offline, or remove the downloaded copy on 2nd tap. Not
   * by row: removing asks first, and the list can change meanwhile.
   */
  downloadToggle(ep: Episode): Promise<void>;
  /** Stop playback and clear the playing session (the browsed feed stays). */
  reset(): void;
}

/**
 * The settings an episode row renders from — `showDl` decides whether the
 * download button exists, `resumePos` whether the saved-position badge and the
 * progress hairline do (see `rowSignature` in ui/views/podcast.ts). Everything
 * else in `Settings` reaches the list through CSS or not at all.
 */
function settingsRowKey(s: Settings): string {
  return `${s.showDl ? 1 : 0}${s.resumePos ? 1 : 0}`;
}

export function emptySession(): PlaybackSession {
  return {
    meta: null,
    req: null,
    episodes: [],
    filtered: [],
    currentIndex: -1,
    currentTrackId: null,
    limited: false,
    total: 0,
    about: '',
    sortAsc: true,
    filter: '',
    mode: 'all',
    hiddenByMode: 0,
    downloadedIds: new Set(),
    status: { kind: 'idle', message: '' },
  };
}

/** Whether a show's list opens oldest first, under the user's default order. */
function opensOldestFirst(dir: SortDir, serial: boolean | undefined): boolean {
  return dir === 'auto' ? serial === true : dir === 'asc';
}

/** Feed order for the list; see `chronological` for how undated feeds sort. */
function sortEpisodes(eps: readonly Episode[], sortAsc: boolean): Episode[] {
  const sorted = chronological(eps);
  if (!sortAsc) sorted.reverse();
  return sorted;
}

/**
 * Apply the text box and the state filter together.
 *
 * One function, because the two used to be applied in three different places
 * (feed load, text input, sort toggle) and a fourth would have been one more
 * chance for them to disagree about what the list currently shows.
 */
function applyFilters(
  sorted: readonly Episode[],
  text: string,
  mode: EpisodeFilter,
  downloadedIds: ReadonlySet<string>,
  feedId: string,
): { filtered: Episode[]; hiddenByMode: number } {
  const q = text.trim().toLowerCase();
  const byText = q
    ? sorted.filter((e) => (e.trackName || '').toLowerCase().includes(q))
    : sorted.slice();
  if (mode === 'all') return { filtered: byText, hiddenByMode: 0 };

  const keep = byText.filter((e) => {
    const id = String(e.trackId);
    const key = historyKey(id, feedId);
    switch (mode) {
      case 'unplayed':
        return !isPlayed(key, e.trackTimeMillis);
      case 'inprogress':
        return savedPosition(key) > RESUME_FLOOR_SEC && !isPlayed(key, e.trackTimeMillis);
      case 'downloaded':
        return downloadedIds.has(id);
    }
  });
  return { filtered: keep, hiddenByMode: byText.length - keep.length };
}

/** The feed's episodes, and the saved ones it no longer lists. */
function withSaved(eps: readonly Episode[], copies: readonly DownloadRecord[]): readonly Episode[] {
  const listed = new Set(eps.map((e) => String(e.trackId)));
  const extra = copies.flatMap((c) => (c.episode && !listed.has(episodeIdOf(c)) ? [c.episode] : []));
  return extra.length ? [...eps, ...extra] : eps;
}

/** How a list was put together, so a refreshed copy can be put together alike. */
type ListView = Pick<PlaybackSession, 'sortAsc' | 'filter' | 'mode'>;

export function createPlaybackController(): PlaybackController {
  const session = signal<PlaybackSession>(emptySession());

  // ── private, non-reactive state ──────────────────────────────────
  /** Aborts feed LOADING only. Never cancels an in-flight audio resolution. */
  let loadAbort: AbortController | null = null;
  let currentBlobUrl: string | null = null;
  /**
   * The episode the element actually holds. `playing` moves to the next episode
   * at once, but the old source keeps playing through the offline lookup, and
   * its `timeupdate` would save the old episode's position under the new id.
   */
  let loaded: { trackId: string; feedId: string } | null = null;
  const isLoaded = (p: { trackId: string; feedId: string } | null): boolean =>
    !!p && p.trackId === loaded?.trackId && p.feedId === loaded.feedId;
  /** How the playing list was put together; the browsed one has its own. */
  let playingView: ListView | null = null;
  /** Counts starts and stops, so work that awaited can tell it was overtaken. */
  let startSeq = 0;
  /** Set while a source swapped in by `resumeAudioAt` has yet to load. */
  let reload: object | null = null;
  /** What the play buttons show, which is what pressing one has to undo. */
  let showsPlaying = false;
  /** The previous `timeupdate` position, so the outro check can tell a tick from a seek. */
  let lastTick = 0;
  /** One-shot: the feed to resume once it paints. See resumeLastPlayed. */
  let resumeOnPaint: string | null = null;
  /** One-shot: the episode to start once the feed paints. See openAndPlay. */
  let playOnPaint: { feedId: string; trackId: string; autoplay: boolean; at?: number } | null =
    null;
  /**
   * A position a shared link asked for. It beats the saved one for that one
   * load and is then forgotten — a link is a pointer, not a new bookmark.
   */
  let seekOnLoad: { id: string; at: number } | null = null;
  /** The queued episode being started, until it is heard playing. */
  let fromQueue: QueueItem | null = null;
  /** The list the queue took over from, for when nothing in it will play. */
  let beforeQueue: { session: PlayingSession; view: ListView | null } | null = null;
  /** Queued episodes that would not play, while the queue looks for one that does. */
  const failedInQueue = new Set<string>();
  /** Stored copies the element refused, which the stream is used instead of. */
  const badCopies = new Set<string>();

  // ── session helpers ──────────────────────────────────────────────
  const patch = (p: Partial<PlaybackSession>): void => session.update((s) => ({ ...s, ...p }));
  /** Force a re-emit (list rows read queue/progress/settings out of band). */
  const bump = (): void => session.update((s) => ({ ...s }));

  /**
   * "41 episodes ✓ · of 2676 in the archive" when the source admits it handed
   * back only part of the show, so a truncated list never reads as the whole.
   */
  function okStatus(count: number, limited: boolean, total?: number): PlaybackStatus {
    const note = !limited ? '' : total ? t('limit_of_total', total) : t('limit_note');
    return { kind: 'ok', message: t('status_ok', count) + (note ? ' · ' + note : '') };
  }

  function rowOf(list: readonly Episode[], trackId: string | null): number {
    return trackId ? list.findIndex((e) => String(e.trackId) === trackId) : -1;
  }

  /**
   * Re-derive where the playing episode sits in the browsed list. -1 whenever
   * the user is looking at a different feed than the one playing.
   */
  function markPlayingRow(): void {
    const s = session();
    const p = playing();
    const onThisFeed = !!p && !!s.meta && p.feedId === s.meta.id;
    const currentTrackId = onThisFeed ? (p as PlayingSession).trackId : null;
    const currentIndex = rowOf(s.filtered, currentTrackId);
    if (s.currentTrackId === currentTrackId && s.currentIndex === currentIndex) return;
    patch({ currentIndex, currentTrackId });
  }

  /** What the listener saved from this feed; the prefetcher's own copies stay invisible. */
  async function savedFor(feedId: string): Promise<DownloadRecord[]> {
    return (await listDownloads()).filter((d) => !d.ephemeral && ownedBy(d, feedId));
  }

  /** What can be listed of a show that cannot be read at all: its saved episodes. */
  async function savedListing(
    feedId: string,
    copies: readonly DownloadRecord[],
  ): Promise<ResolvedFeed | null> {
    const episodes = copies.flatMap((c) => (c.episode ? [c.episode] : []));
    if (!episodes.length) return null;
    const meta = subscriptions().find((f) => String(f.id) === feedId) ??
      (await getResume(feedId))?.meta ?? { name: '', artist: '', art: '' };
    return { meta: { ...meta, id: feedId }, episodes, limited: true };
  }

  const idsOf = (copies: readonly DownloadRecord[]): ReadonlySet<string> =>
    new Set(copies.map(episodeIdOf));

  function showDownloaded(ids: ReadonlySet<string>): void {
    const was = session().downloadedIds;
    if (was.size === ids.size && [...ids].every((id) => was.has(id))) return;
    patch({ downloadedIds: ids });
    if (session().mode === 'downloaded') refilter();
  }

  // ── feed opening (stale-while-revalidate) ────────────────────────
  /** The show listed from its downloads alone, which is read again when it is opened. */
  let savedOnly: string | null = null;

  /** `refresh` reads the feed again behind the list that is already on screen. */
  function openFeed(req: FeedRequest, refresh = false): void {
    const cur = session();
    const feedId = feedIdOf(req);
    const onScreen = cur.meta?.id === feedId && cur.episodes.length > 0;
    // Re-entering the already-loaded feed: keep the list (and its scroll state).
    if (onScreen && !refresh && savedOnly !== feedId) return;

    // A request to start or resume an episode belongs to the feed it was made for.
    if (playOnPaint && playOnPaint.feedId !== feedId) playOnPaint = null;
    if (resumeOnPaint !== feedId) resumeOnPaint = null;

    loadAbort?.abort();
    const ctrl = new AbortController();
    loadAbort = ctrl;
    const sig = ctrl.signal;
    // Bound to this load's controller: reading `loadAbort` when the timer fires
    // would abort whichever feed is loading by then.
    let timedOut = false;
    const timeout = setTimeout(
      () => {
        timedOut = true;
        ctrl.abort();
      },
      req.kind === 'itunes' ? 10000 : 25000,
    );

    // NOTE: no embedStop(), no clearQueue(), no audio.src write here. Browsing a
    // feed is not a playback action — that conflation is the bug this split fixes.
    const loading: PlaybackStatus = { kind: 'loading', message: t('status_loading') };
    if (onScreen) patch({ status: loading });
    else {
      session.set({
        ...emptySession(),
        req,
        sortAsc: cur.sortAsc,
        filter: cur.filter,
        mode: cur.mode,
        status: loading,
      });
    }

    let painted = onScreen; // true once a list (cache or network) is on screen
    let copies: readonly DownloadRecord[] = [];
    /** The order this load gave the list, to tell a flip by the listener from it. */
    let givenAsc: boolean | null = null;

    /** Only the network's answer is final; `saved` is a show's downloads and nothing else. */
    const applyResolved = (
      resolved: ResolvedFeed,
      source: 'network' | 'stored' | 'saved',
    ): void => {
      if (!resolved.episodes.length) throw new Error(t('ep_not_found'));
      const final = source === 'network';
      savedOnly = source === 'saved' ? feedId : null;
      const eps = withSaved(resolved.episodes, copies);

      const live = session();
      const flipped = onScreen || (givenAsc !== null && live.sortAsc !== givenAsc);
      const sortAsc = flipped
        ? live.sortAsc
        : opensOldestFirst(settings().defaultSort, resolved.serial);
      if (!flipped) givenAsc = sortAsc;
      const sorted = sortEpisodes(eps, sortAsc);

      const { filtered, hiddenByMode } = applyFilters(
        sorted,
        live.filter,
        live.mode,
        live.downloadedIds,
        resolved.meta.id,
      );

      patch({
        meta: resolved.meta,
        limited: resolved.limited,
        total: resolved.total ?? 0,
        about: resolved.about ?? '',
        episodes: sorted,
        filtered,
        hiddenByMode,
        sortAsc,
        status: okStatus(sorted.length, resolved.limited, resolved.total),
      });
      markPlayingRow();
      // A refresh of the feed that is playing picks up new items and background
      // title fills, so prev/next keep walking a current list.
      if (source !== 'saved') adoptRefreshedEpisodes(resolved.meta, eps);

      // OPML imports carry only a title, so backfill the real artwork/author
      // for a feed the user is already subscribed to.
      refreshSubscription(resolved.meta);

      // Never steals the transport from something already playing.
      if (resumeOnPaint === feedId) {
        if (playing()) resumeOnPaint = null;
        else if (resumeListed(feedId) || final) resumeOnPaint = null;
      }

      /**
       * Asked for by id, so this one DOES take the transport: the listener
       * tapped a specific episode. It survives a state filter that would hide
       * the row — `episodes` rather than `filtered` — because refusing to play
       * what was asked for would be the wrong answer to the wrong question.
       */
      if (playOnPaint && playOnPaint.feedId === feedId) {
        const wanted = playOnPaint;
        if (startById(wanted.trackId, wanted.autoplay, wanted.at)) {
          playOnPaint = null;
        } else if (final) {
          // The stored copy can predate the episode (a link shared the day it
          // came out), so only the network's answer may say it does not exist.
          playOnPaint = null;
          toast(t('ep_not_found'), 'error');
        }
      }

      painted = true;
    };

    void (async () => {
      // Only user downloads light up the row's download state; a copy the
      // prefetcher made is invisible bookkeeping.
      copies = await savedFor(feedId);
      if (!sig.aborted) showDownloaded(idsOf(copies));

      // Paint the cached copy instantly, then refresh from the network. Behind a
      // list that is already up it only helps if it has the episode asked for:
      // the background check stores new ones there, and may be all there is offline.
      const wanted = playOnPaint?.feedId === feedId ? playOnPaint.trackId : null;
      const cached = onScreen && !wanted ? undefined : await getCachedFeed(feedId);
      const has = (list?: readonly Episode[]): boolean =>
        !!list && withSaved(list, copies).some((e) => String(e.trackId) === wanted);
      let first = !onScreen || has(cached?.feed.episodes) ? cached?.feed : undefined;
      let source: 'stored' | 'saved' = 'stored';
      // Or the episode is among the downloads, which that list can take in.
      if (!first && onScreen && wanted && cur.meta && has(cur.episodes)) {
        const { meta, episodes, limited, total, about } = cur;
        first = { meta, episodes, limited, about, ...(total ? { total } : {}) };
        if (savedOnly === feedId) source = 'saved';
      }
      if (first && !sig.aborted) {
        try {
          applyResolved(first, source);
        } catch {
          /* unusable cache entry — skeleton stays until network */
        }
      }

      try {
        const resolved = await resolveFeed(req, {
          signal: sig,
          onListed: () => clearTimeout(timeout),
        });
        clearTimeout(timeout);
        if (sig.aborted) return;
        /**
         * Read again, because this resolve may have renamed them. The archive
         * switch re-keys downloads onto the feed's ids while it runs
         * (feeds/archive.ts), and the set above was read before it — so on the
         * one load where a show migrates, every downloaded episode showed as
         * not downloaded, the Downloaded filter as empty, and tapping the
         * button would have fetched a file already on the device. It came back
         * on the next visit, which is exactly the kind of bug nobody reports.
         * Before the list is painted: under its old id a saved episode would
         * look like one the feed had dropped, and be listed twice.
         */
        copies = await savedFor(feedId);
        void putCachedFeed(resolved);
        if (sig.aborted) return;
        showDownloaded(idsOf(copies));
        applyResolved(resolved, 'network');
      } catch (e) {
        clearTimeout(timeout);
        const err = e as Error;
        // Opening another feed aborts this one and is not a failure. The
        // deadline is: it is how a request that never answers ends, and
        // returning here left the skeleton and "Loading…" up for good.
        if (err.name === 'AbortError' && !(timedOut && loadAbort === ctrl)) return;
        const message =
          err.message === PRIVATE_FEED_ERROR
            ? t('private_feed_err')
            : err.message === PROXIES_DISABLED_ERROR
              ? t('proxies_disabled_err')
              : t('status_err') + errorText(err);
        if (!painted) {
          const saved = await savedListing(feedId, copies);
          if (loadAbort !== ctrl) return;
          if (saved) {
            const asked = playOnPaint !== null;
            applyResolved(saved, 'saved');
            resumeOnPaint = null;
            // Why the rest of the show is missing, or the episode asked for.
            if (!asked || playOnPaint) toast(message, 'error');
            playOnPaint = null;
            return;
          }
        }
        if (painted) {
          // The list that is up stays usable. An episode that was asked for and
          // is not on it has just become impossible to start, which only the
          // listener waiting for it needs to hear.
          const s = session();
          if (s.status.kind === 'loading') {
            patch({ status: okStatus(s.episodes.length, s.limited, s.total) });
          }
          resumeOnPaint = null;
          if (playOnPaint?.feedId === feedId) {
            playOnPaint = null;
            toast(message, 'error');
          }
          return;
        }
        patch({ status: { kind: 'error', message } });
      }
    })();
  }

  /**
   * A refreshed copy of the PLAYING feed replaces its episode snapshot, as long
   * as the playing track is still in it (so the index can be remapped). Any
   * other feed's refresh is ignored — that is the whole point of the split.
   *
   * It is put together the way the playing list was, not the way the list on
   * screen is: browsing back to a show resets its order and may carry a filter
   * over from another one, and neither may change what plays next.
   */
  function adoptRefreshedEpisodes(meta: FeedMeta, refreshed: readonly Episode[]): void {
    const p = playing();
    if (!p || p.feedId !== meta.id || !playingView) return;
    const listed = new Set(p.episodes.map((e) => String(e.trackId)));
    let trackId = p.trackId;
    if (!refreshed.some((e) => String(e.trackId) === trackId)) {
      // The archive switch gives the same audio a new id. Its saved position has
      // moved there, so what is playing has to be saved there as well.
      const renamed = new Map(buildEpisodeRemap(p.episodes, refreshed));
      const id = renamed.get(trackId);
      if (!id) return;
      for (const to of renamed.values()) listed.add(to);
      trackId = id;
      if (isLoaded(p)) loaded = { trackId: id, feedId: p.feedId };
    }
    const { sortAsc, filter, mode } = playingView;
    const sorted = sortEpisodes(refreshed, sortAsc);
    // An episode already in the list stays, even if the filter would drop it
    // now: hearing one must not take away the way back to it.
    const { filtered } = applyFilters(
      sorted,
      filter,
      mode,
      session().downloadedIds,
      meta.id,
    );
    for (const e of filtered) listed.add(String(e.trackId));
    const episodes = sorted.filter((e) => listed.has(String(e.trackId)));
    playing.set({ ...p, meta, episodes, index: rowOf(episodes, trackId), trackId });
    markPlayingRow();
  }

  // ── playback ─────────────────────────────────────────────────────

  /** Play from the browsed list (the only entry point the feed view needs). */
  function playEpisode(idx: number, autoplay = false): void {
    const s = session();
    if (idx < 0 || idx >= s.filtered.length || !s.meta) return;
    start(
      {
        feedId: s.meta.id,
        meta: s.meta,
        // Snapshot of what the user is looking at: "next" means the next row.
        episodes: s.filtered.slice(),
        index: idx,
        trackId: String(s.filtered[idx]?.trackId ?? ''),
      },
      autoplay,
      s,
    );
  }

  /** Move within the PLAYING feed — independent of what is on screen. */
  function playAt(p: PlayingSession, index: number, autoplay: boolean): void {
    const ep = p.episodes[index];
    if (!ep) return;
    start({ ...p, index, trackId: String(ep.trackId) }, autoplay);
  }

  /**
   * The single place that writes the playing session and touches the transport.
   * `view` comes with a new list; moving within the playing one keeps its own.
   */
  function start(next: PlayingSession, autoplay: boolean, view = playingView): void {
    const ep = next.episodes[next.index];
    if (!ep || !next.trackId) return;

    startSeq++;
    fromQueue = null;
    beforeQueue = null;
    noteUserIntent(autoplay);
    const shown = session();
    if (shown.status.kind === 'error' && shown.episodes.length) {
      patch({ status: okStatus(shown.episodes.length, shown.limited, shown.total) });
    }
    playingView = view && { sortAsc: view.sortAsc, filter: view.filter, mode: view.mode };
    playing.set(next);
    markPlayingRow();

    void startAudioPreferOffline(ep.episodeUrl || '', next.trackId, next.feedId, autoplay);

    const label = nowPlayingLabel(next);
    setMediaMetadata({
      title: label?.title ?? '',
      artist: next.meta.artist || '',
      album: next.meta.name || '',
      artworkUrl: label?.art ?? '',
    });

    setLastPlayed(next.feedId, next.trackId);
    // Small projection for Home, so it never has to deserialize a whole archive
    // just to render one row.
    void putResume({ id: next.feedId, meta: next.meta, episode: ep, updatedAt: Date.now() });
    bump();
  }

  /** Play the downloaded copy when one exists, otherwise the stream URL. */
  async function startAudioPreferOffline(
    src: string,
    id: string,
    feedId: string,
    autoplay: boolean,
  ): Promise<void> {
    // Asks storage directly rather than the browsed feed's `downloadedIds`,
    // which is the wrong set for a queued episode from another feed.
    const seq = startSeq;
    const local = await storedCopy(id, feedId);
    if (seq !== startSeq) {
      if (local) URL.revokeObjectURL(local); // user moved on during the lookup
      return;
    }
    startAudio(local ?? src, id, feedId, autoplay);
  }

  /** The saved copy, unless the element refused it and there is a network to use instead. */
  async function storedCopy(id: string, feedId: string): Promise<string | null> {
    if (badCopies.has(copyKey(id, feedId)) && navigator.onLine !== false) return null;
    return offlineAudioUrl(id, feedId);
  }

  const copyKey = (id: string, feedId: string): string => feedId + '\n' + id;

  /**
   * Guard for the app's only media sink: an enclosure URL comes from an
   * untrusted feed, so only https and our own blob: copies get through.
   *
   * The API base is the deliberate exception: in local dev the worker is plain
   * http on loopback, which is also why the CSP lists it under media-src.
   */
  function safeMediaSrc(src: string): string {
    if (src.startsWith('blob:')) return src;
    const https = httpsOnly(src);
    if (https) return https;
    if (API_BASE && src.startsWith(API_BASE + '/')) return src;
    return '';
  }

  /**
   * The episode cannot be played. The status line belongs to the feed list, so
   * on its own it says nothing with the Now Playing sheet open or on Home, where
   * the play button would just stop working — hence the toast as well. And on
   * another show's list it would be about an episode that is not there.
   */
  async function audioFailed(): Promise<void> {
    if (session().meta?.id === playing()?.feedId) {
      patch({ status: { kind: 'error', message: t('audio_err') } });
    }
    const item = fromQueue;
    const seq = startSeq;
    // Offline only a saved episode can take over. Without one this stays where
    // it is: what is missing is the connection.
    const stuck = navigator.onLine === false && !(await savedInQueue()).length;
    if (seq !== startSeq) return;
    if (!item || stuck) {
      toast(t('audio_err'), 'error');
      return;
    }
    // The queue moves on to what does play. This one goes to its end rather
    // than out of it: the host may be back by the next time round.
    fromQueue = null;
    failedInQueue.add(queueKey(item));
    enqueue(item);
    void playFromQueue(true);
  }

  /** Leave the element with nothing to play, and every surface showing that. */
  function unload(): void {
    resetRecovery();
    reload = null;
    loaded = null;
    audio.removeAttribute('src');
    audio.load();
    if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
    pbPause();
  }

  function startAudio(src: string, id: string, feedId: string, autoplay: boolean): void {
    const isBlob = src.startsWith('blob:');
    const safe = safeMediaSrc(src);
    if (!safe) {
      // The previous episode would otherwise play on under this one's name.
      noteUserIntent(false);
      unload();
      void audioFailed();
      return;
    }
    if (currentBlobUrl && currentBlobUrl !== safe) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
    if (isBlob) currentBlobUrl = safe;
    resetRecovery(); // a new source starts with a clean failure budget
    // Said again here: the previous source may have ended during the lookup,
    // which the watchdog reads as the end of playback.
    noteUserIntent(autoplay);
    reload = null;
    audio.src = safe;
    audio.load();
    loaded = { trackId: id, feedId };
    lastTick = 0;
    if (!isBlob) {
      // Streaming from the network — start pulling a local copy alongside it.
      // A blob source is already local, so there is nothing to prefetch.
      // Armed after the source swap: before it, the element still reports the
      // previous episode's position, which skewed both the remaining-time
      // check and the first listening-credit delta.
      const p = playing();
      const ep = p?.episodes[p.index];
      if (p && ep && String(ep.trackId) === id && !badCopies.has(copyKey(id, p.feedId))) {
        prefetchEpisode(ep, p.feedId);
      }
    }
    /**
     * The `canplay` listener below outlives this source when the listener
     * moves on before it fires, and would then run against the next episode's
     * `canplay` — seeking that episode to THIS one's saved position.
     */
    const loadedSrc = audio.src;
    /**
     * `canplay` can fire before the element will accept a seek: until the first
     * range request lands, `seekable` is still empty and `currentTime = saved`
     * is silently dropped. Playback then starts from the top, and the next
     * `timeupdate` writes that position over the saved one — the resume is not
     * just skipped, it is destroyed. So keep trying until the seek takes.
     *
     * It stops as soon as the listener is genuinely under way (past the same
     * floor the position is saved at), because past that point a jump is an
     * interruption rather than a restore.
     */
    const resumeTo = (target: number): void => {
      const forSrc = audio.src;

      function attempt(): boolean {
        const ranges = audio.seekable;
        if (!ranges.length || ranges.end(ranges.length - 1) < target) return false;
        audio.currentTime = target;
        return true;
      }

      function stop(): void {
        audio.removeEventListener('progress', retry);
        audio.removeEventListener('canplaythrough', retry);
        audio.removeEventListener('timeupdate', retry);
      }

      function retry(): void {
        // A new episode reuses the element; its listeners must not seek it.
        if (audio.src !== forSrc || audio.currentTime > RESUME_FLOOR_SEC || attempt()) stop();
      }

      if (attempt()) return;
      audio.addEventListener('progress', retry);
      audio.addEventListener('canplaythrough', retry);
      audio.addEventListener('timeupdate', retry);
    };

    const applyPrefs = (): void => {
      if (audio.src !== loadedSrc) return;
      const S = settings();
      // The show's own speed when it has one; the global default otherwise.
      audio.playbackRate = speedFor(playing()?.feedId);
      /**
       * A shared link's position wins over the saved one, and only once: it
       * says "start here", which is exactly what the saved position would
       * otherwise override. Consumed whether or not the seek lands, so it can
       * never leak into the next episode.
       */
      if (seekOnLoad && seekOnLoad.id === id) {
        const target = seekOnLoad.at;
        seekOnLoad = null;
        resumeTo(target);
        return;
      }
      const trim = trimFor(playing()?.feedId);
      let from = 0;
      if (S.resumePos) {
        const key = historyKey(id, feedId);
        const saved = savedPosition(key);
        if (
          saved > RESUME_FLOOR_SEC &&
          isFinite(audio.duration) &&
          saved < audio.duration - 2 &&
          !(isPlayed(key) && finishedAtOutro(saved, audio.duration, trim))
        ) {
          from = saved;
        }
      }
      // A resume is left where it was; only a start inside the intro moves.
      const target = startPastIntro(from, audio.duration, trim);
      if (target > 0) resumeTo(target);
    };
    if (audio.readyState >= 2) applyPrefs();
    else audio.addEventListener('canplay', applyPrefs, { once: true });
    if (autoplay) {
      audio.play()?.catch(() => {
        /* autoplay blocked */
      });
    }
  }

  /**
   * Swap in a freshly resolved URL without disturbing the session, the queue or
   * the Media Session notification: same track, same position, same rate. Used
   * by the recovery watchdog and by the prefetch handoff.
   *
   * Whether to play is decided when the new source is ready, not when the swap
   * starts: loading can take seconds and the listener may pause or stop
   * meanwhile. A prefetch can also land minutes after they paused, and
   * restarting the episode then would be the app making noise nobody asked for.
   */
  function resumeAudioAt(url: string, positionSec: number): void {
    const safe = safeMediaSrc(url);
    if (!safe) return;
    // `reresolve` may hand back a blob: URL when a download landed mid-episode,
    // so this path owes the same revocation bookkeeping as `startAudio`.
    if (currentBlobUrl && currentBlobUrl !== safe) {
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
    if (safe.startsWith('blob:')) currentBlobUrl = safe;
    audio.src = safe;
    audio.load();
    const mine = {};
    reload = mine;
    audio.addEventListener(
      'loadedmetadata',
      () => {
        // Another episode, or another attempt, was started before this source
        // got that far.
        if (reload !== mine) return;
        reload = null;
        if (Number.isFinite(positionSec) && positionSec > 0) audio.currentTime = positionSec;
        // Not read off the element: `load()` puts its rate back to 1.
        audio.playbackRate = speedFor(playing()?.feedId);
        if (!userWantsPlayback()) return;
        audio.play()?.catch(() => {
          /* the OS may refuse while backgrounded; the next attempt retries */
        });
      },
      { once: true },
    );
  }

  /**
   * Playing as far as the listener is concerned. The element reads as paused
   * while a reload is loading, which is not a pause anyone asked for.
   */
  function underWay(): boolean {
    return !pbPaused() || ((reload !== null || !!audio.error) && userWantsPlayback());
  }

  function togglePlay(): void {
    const p = playing();
    if (!p) return;
    if (!audio.src) {
      start(p, true); // nothing loaded yet, or it could not be: try from the top
      return;
    }
    if (reload || audio.error ? showsPlaying : !pbPaused()) {
      noteUserIntent(false);
      pbPause();
    } else {
      requestPlay();
    }
  }

  function seekRel(seconds: number): void {
    if (!playing()) return;
    const dur = pbDuration();
    if (!Number.isFinite(dur) || !dur) return;
    pbSeekTo(Math.max(0, Math.min(pbCurrent() + seconds, dur)));
  }

  function prev(): void {
    playOnPaint = null;
    const p = playing();
    if (p && p.index > 0) playAt(p, p.index - 1, underWay());
  }
  function next(): void {
    playOnPaint = null;
    const p = playing();
    if (p && p.index < p.episodes.length - 1) playAt(p, p.index + 1, underWay());
  }

  // ── sort & filter ────────────────────────────────────────────────
  /**
   * Publish a new list together with the playing row's place in it. Published
   * after it, the list renders once with the row's old place, and the view
   * grows its window to that.
   */
  function patchList(filtered: Episode[], rest: Partial<PlaybackSession>): void {
    patch({ ...rest, filtered, currentIndex: rowOf(filtered, session().currentTrackId) });
  }

  function toggleSort(): void {
    const s = session();
    patchList(s.filtered.slice().reverse(), {
      sortAsc: !s.sortAsc,
      episodes: s.episodes.slice().reverse(),
    });
  }

  function setFilter(q: string): void {
    const s = session();
    const { filtered, hiddenByMode } = applyFilters(s.episodes, q, s.mode, s.downloadedIds, s.meta?.id ?? '');
    patchList(filtered, { filter: q, hiddenByMode });
  }

  function setFilterMode(mode: EpisodeFilter): void {
    const s = session();
    if (s.mode === mode) return;
    const { filtered, hiddenByMode } = applyFilters(s.episodes, s.filter, mode, s.downloadedIds, s.meta?.id ?? '');
    patchList(filtered, { mode, hiddenByMode });
  }

  /** Recompute the visible list from whatever the filters currently are. */
  function refilter(): void {
    const s = session();
    const { filtered, hiddenByMode } = applyFilters(s.episodes, s.filter, s.mode, s.downloadedIds, s.meta?.id ?? '');
    patchList(filtered, { hiddenByMode });
  }

  /** `playedRevision` drives the re-render, so there is nothing else to do. */
  function togglePlayed(idx: number): void {
    const ep = session().filtered[idx];
    if (!ep) return;
    const id = String(ep.trackId);
    const feedId = session().meta?.id ?? '';
    const nowPlayed = togglePlayedMark(historyKey(id, feedId), ep.trackTimeMillis);
    if (nowPlayed) void cleanUpAfterPlayed(id, feedId);
  }

  /**
   * Reclaim the space a finished episode was using, when the listener asked
   * for that. Only ever a finished episode, so nothing useful disappears.
   */
  async function cleanUpAfterPlayed(trackId: string, feedId: string): Promise<void> {
    if (!settings().deleteAfterPlayed || !trackId) return;
    if (await isDownloaded(trackId, feedId)) await removeDownload(trackId, feedId);
  }

  // ── queue ────────────────────────────────────────────────────────
  function toggleQueued(idx: number): void {
    const s = session();
    const ep = s.filtered[idx];
    if (!ep || !s.meta) return;
    const ref = { feedId: s.meta.id, trackId: String(ep.trackId) };
    if (queuePosition(ref)) {
      removeFromQueue(ref);
    } else {
      const item: QueueItem = {
        ...ref,
        title: ep.trackName || t('ep_fallback', idx + 1),
        feedName: s.meta.name || '',
      };
      enqueue(item);
      toast(t('queued'));
    }
    bump();
  }

  async function savedInQueue(): Promise<QueueItem[]> {
    const items = queue().slice();
    const saved = await Promise.all(items.map((i) => isDownloaded(i.trackId, i.feedId)));
    return items.filter((_, i) => saved[i]);
  }

  const queueKey = (i: Pick<QueueItem, 'feedId' | 'trackId'>): string => i.feedId + '\n' + i.trackId;

  /**
   * Play the first queued episode that can be played. One whose show cannot be
   * reached right now is passed over and stays queued, and so is one whose audio
   * has just failed; one its show no longer lists is dropped.
   */
  async function playFromQueue(afterFailure = false): Promise<void> {
    if (!afterFailure) failedInQueue.clear();
    // Finding an episode can take a network request, and whatever the listener
    // starts meanwhile wins over it.
    const seq = startSeq;
    const overtaken = (): boolean => seq !== startSeq || userWantsPlayback();
    let unreachable = failedInQueue.size > 0;
    let gone = false;
    const offline = afterFailure && navigator.onLine === false;
    for (const item of offline ? await savedInQueue() : queue().slice()) {
      if (failedInQueue.has(queueKey(item))) continue;
      if (!queuePosition(item)) continue; // removed while an earlier one was tried
      const outcome = await playQueueItem(item, overtaken);
      if (outcome === 'done') return;
      if (outcome === 'removed') continue;
      if (outcome === 'gone') {
        removeFromQueue(item);
        gone = true;
      } else unreachable = true;
    }
    if (unreachable) toast(t('audio_err'), 'error');
    else if (gone) toast(t('ep_not_found'), 'error');
    // What stays queued must not be the end of the show that was playing.
    const back = beforeQueue;
    if (back && settings().autoNext && !overtaken()) {
      const { session: p, view } = back;
      const index = p.episodes.findIndex(
        (e, i) =>
          i > p.index && !failedInQueue.has(queueKey({ feedId: p.feedId, trackId: String(e.trackId) })),
      );
      const ep = p.episodes[index];
      if (ep) start({ ...p, index, trackId: String(ep.trackId) }, true, view);
    }
    failedInQueue.clear();
  }

  /**
   * Play a queued episode, which may belong to a feed that is neither playing
   * nor on screen: the playing session is rebuilt from the cached feed, or from
   * the network when it was never cached. `done` also covers being overtaken.
   */
  async function playQueueItem(
    item: QueueItem,
    overtaken: () => boolean,
  ): Promise<'done' | 'gone' | 'removed' | 'unreachable'> {
    const fromList = (meta: FeedMeta, episodes: Episode[], view: ListView | null): boolean => {
      if (overtaken()) return true;
      const index = episodes.findIndex((e) => String(e.trackId) === item.trackId);
      if (index < 0) return false;
      removeFromQueue(item);
      const back = beforeQueue;
      start({ feedId: meta.id, meta, episodes, index, trackId: item.trackId }, true, view);
      fromQueue = item;
      beforeQueue = back;
      return true;
    };

    const p = playing();
    if (p && p.feedId === item.feedId && fromList(p.meta, p.episodes, playingView)) {
      return 'done';
    }
    const s = session();
    if (s.meta && s.meta.id === item.feedId && fromList(s.meta, s.filtered, s)) return 'done';

    const fromFeed = (feed: ResolvedFeed): boolean => {
      const sortAsc = opensOldestFirst(settings().defaultSort, feed.serial);
      const view: ListView = { sortAsc, filter: '', mode: 'all' };
      return fromList(feed.meta, sortEpisodes(withSaved(feed.episodes, copies), sortAsc), view);
    };

    let copies = await savedFor(item.feedId);
    const cached = await getCachedFeed(item.feedId);
    if (!queuePosition(item)) return 'removed';
    if (cached && fromFeed(cached.feed)) return 'done';

    const req = requestFromFeedId(item.feedId);
    if (!req) return 'gone';
    // A host that answers and then goes quiet would hold up the whole queue.
    const ctrl = new AbortController();
    const deadline = setTimeout(() => ctrl.abort(), QUEUE_FEED_MS);
    try {
      const resolved = await resolveFeed(req, { signal: ctrl.signal });
      void putCachedFeed(resolved);
      copies = await savedFor(item.feedId); // it may have just renamed them
      if (!queuePosition(item)) return 'removed';
      if (fromFeed(resolved)) return 'done';
      // Part of an archive cannot say that an episode is not in it.
      return resolved.limited ? 'unreachable' : 'gone';
    } catch {
      if (overtaken()) return 'done';
      if (!queuePosition(item)) return 'removed';
      const saved = await savedListing(item.feedId, copies);
      if (!queuePosition(item)) return 'removed';
      return saved && fromFeed(saved) ? 'done' : 'unreachable';
    } finally {
      clearTimeout(deadline);
    }
  }

  // ── downloads ────────────────────────────────────────────────────
  async function downloadToggle(ep: Episode): Promise<void> {
    const s = session();
    const id = String(ep.trackId);
    const feedId = s.meta?.id ?? '';
    // The transfer can outlast the visit: by the time it ends, the list on
    // screen may be another show's.
    const mark = (saved: boolean): void => {
      if (session().meta?.id !== s.meta?.id) return;
      const ids = new Set(session().downloadedIds);
      if (saved) ids.add(id);
      else ids.delete(id);
      showDownloaded(ids);
    };

    // A tap while it is downloading means stop. The outcome is reported by the
    // call that started it, so there is nothing to await here.
    if (isDownloading(id, feedId)) {
      cancelDownload(id, feedId);
      return;
    }

    // Second tap on a downloaded episode removes the offline copy.
    if (s.downloadedIds.has(id)) {
      await removeDownload(id, feedId);
      mark(false);
      toast(t('dl_removed'));
      return;
    }

    const outcome = await startDownload(ep, feedId);
    if (outcome === 'aborted') {
      toast(t('dl_cancelled'));
      bump();
      return;
    }
    if (outcome === 'already') return;
    if (outcome === 'ok') {
      badCopies.delete(copyKey(id, feedId));
      mark(true);
      toast(t('dl_saved'));
      return;
    }
    if (outcome === 'no-url') {
      toast(t('dl_not_found'), 'error');
      bump();
      return;
    }
    if (outcome === 'no-space') {
      // A browser file download would hit the same limit — say so instead.
      toast(t('dl_no_space'), 'error');
      bump();
      return;
    }
    if (outcome === 'network') {
      // The browser would meet the same dead connection in a new tab.
      toast(t('dl_network'), 'error');
      bump();
      return;
    }
    // CORS-blocked CDN etc. → hand the URL to the browser instead.
    const fb = downloadEpisode(ep);
    toast(
      fb === 'opened' ? t('dl_opened_tab') : t('dl_not_found'),
      fb === 'opened' ? 'info' : 'error',
    );
    bump();
  }

  /**
   * Play an episode of the browsed feed by id, whatever the filters are doing.
   * Falls back to the unfiltered list so a hidden row is still playable.
   */
  function startById(trackId: string, autoplay: boolean, at?: number): boolean {
    const s = session();
    if (!s.meta) return false;
    const index = s.episodes.findIndex((e) => String(e.trackId) === trackId);
    if (index < 0) return false;
    // Armed before the load, because `startAudio` reads it while attaching.
    seekOnLoad = at && at > 0 ? { id: trackId, at } : null;

    const inView = s.filtered.findIndex((e) => String(e.trackId) === trackId);
    if (inView >= 0) {
      playEpisode(inView, autoplay);
      return true;
    }
    // Hidden by a state filter, and still playable: refusing to play what was
    // asked for would be the wrong answer to the wrong question.
    start(
      { feedId: s.meta.id, meta: s.meta, episodes: s.episodes.slice(), index, trackId },
      autoplay,
      { sortAsc: s.sortAsc, filter: '', mode: 'all' },
    );
    return true;
  }

  function openAndPlay(
    req: FeedRequest,
    trackId: string,
    { autoplay = true, at }: { autoplay?: boolean; at?: number } = {},
  ): void {
    const feedId = feedIdOf(req);
    const s = session();
    const listed = s.meta?.id === feedId && s.episodes.length > 0;
    playOnPaint = null;
    if (listed && startById(trackId, autoplay, at)) return;
    playOnPaint = { feedId, trackId, autoplay, ...(at ? { at } : {}) };
    // A list already on screen can predate the episode, as a stored copy can:
    // the background check finds new ones without touching it.
    openFeed(req, listed);
  }

  /** Load the episode this feed was left on, if it is in the list. */
  function resumeListed(feedId: string): boolean {
    const lastId = getLastPlayed(feedId);
    const idx = rowOf(session().filtered, lastId);
    if (idx < 0) return false;
    playEpisode(idx, false);
    return true;
  }

  function resumeLastPlayed(): void {
    const s = session();
    if (!s.req || playing()) return;
    const feedId = feedIdOf(s.req);
    // Already on the feed (openFeed short-circuits), so act on what is painted.
    if (s.meta?.id === feedId && s.filtered.length) resumeListed(feedId);
    else resumeOnPaint = feedId;
  }

  function retry(): void {
    const req = session().req;
    if (req) openFeed(req, true);
  }

  function reset(): void {
    startSeq++;
    fromQueue = null;
    beforeQueue = null;
    playOnPaint = null;
    resumeOnPaint = null;
    noteUserIntent(false);
    // Unloaded, not just paused: a headset's play button would otherwise start
    // audio that no surface in the app shows any more.
    unload();
    playing.set(null);
    clearMediaMetadata();
    setPlaybackState('none');
    markPlayingRow();
  }

  // ── recovery watchdog ────────────────────────────────────────────
  // Re-mints the proxied URL and continues from the same second when a range
  // request dies mid-episode — the failure mode that ends backgrounded
  // playback. RSS enclosures get the same treatment with their original URL,
  // which is enough for a CDN blip.
  // Same `resumeAudioAt` seam as recovery: the handoff to a completed local
  // copy is exactly a source swap that must not disturb anything else.
  initPrefetch({
    handoff: resumeAudioAt,
    currentTrackId: () => playing()?.trackId ?? null,
    currentFeedId: () => playing()?.feedId ?? null,
    currentPosition: () => audio.currentTime,
  });

  initRecovery({
    reresolve: async () => {
      const p = playing();
      if (!p) return null;
      const ep = p.episodes[p.index];
      if (!ep) return null;
      const local = await storedCopy(p.trackId, p.feedId);
      if (local) return local; // a download landed meanwhile — best possible answer
      return httpsOnly(ep.episodeUrl || '') || null;
    },
    resume: resumeAudioAt,
    sourceFailed: () => {
      const p = playing();
      const ep = p?.episodes[p.index];
      if (!p || !ep || !currentBlobUrl || audio.src !== currentBlobUrl) return false;
      badCopies.add(copyKey(p.trackId, p.feedId));
      // The listener's own download stays, for them to delete; the app's copy
      // is not listed anywhere they could.
      void discardPrefetched(p.trackId, p.feedId);
      if (navigator.onLine === false) return false;
      if (audio.currentTime > 0) seekOnLoad = { id: p.trackId, at: audio.currentTime };
      void startAudioPreferOffline(
        ep.episodeUrl || '',
        p.trackId,
        p.feedId,
        userWantsPlayback(),
      );
      return true;
    },
    onGiveUp: () => {
      // The element may still be waiting to play; paused, the next press on
      // play is a play.
      pbPause();
      void audioFailed();
    },
  });

  /**
   * The episode is over: by running out of audio, or by reaching the show's
   * outro. Mark it heard before anything else decides what happens next. A
   * feed that publishes no duration has no percentage to derive this from, so
   * this is the only signal it will ever get — and the sleep timer below can
   * end the turn early.
   */
  function finishEpisode(): void {
    const ended = playing();
    if (ended) {
      notePlaybackEnded(historyKey(ended.trackId, ended.feedId));
      void cleanUpAfterPlayed(ended.trackId, ended.feedId);
    }
    // "Sleep at end of episode" must win over both the queue and auto-next.
    if (consumeSleepAtEpisodeEnd()) return;
    const p = playing();
    if (!p) return;
    // Queue wins over plain list order, and may point at another feed.
    removeFromQueue(p);
    if (queue().length) {
      beforeQueue = { session: p, view: playingView };
      void playFromQueue();
      return;
    }
    if (settings().autoNext && p.index < p.episodes.length - 1) {
      playAt(p, p.index + 1, true);
    }
  }

  // ── engine wiring ────────────────────────────────────────────────
  onEngine((e) => {
    switch (e.type) {
      case 'play':
        showsPlaying = true;
        document.body.classList.add('is-playing');
        setPlaybackState('playing');
        break;
      case 'pause': {
        showsPlaying = false;
        document.body.classList.remove('is-playing');
        setPlaybackState('paused');
        // `timeupdate` is throttled, so the last quarter-second before a pause
        // may never have been saved — and a pause is when the listener is most
        // likely to pick up the other device.
        const p = playing();
        if (p && isLoaded(p) && audio.currentTime > RESUME_FLOOR_SEC) {
          savePosition(historyKey(p.trackId, p.feedId), audio.currentTime);
        }
        break;
      }
      case 'ended': {
        // The old episode can run out during the lookup for the one just
        // started. It was heard; the new one was not, and still has to play.
        const p = playing();
        if (loaded && p && !isLoaded(p)) {
          notePlaybackEnded(historyKey(loaded.trackId, loaded.feedId));
          break;
        }
        finishEpisode();
        break;
      }
      case 'timeupdate': {
        const p = playing();
        if (!audio.paused && !e.seek && e.current > 0) {
          fromQueue = null;
          beforeQueue = null;
        }
        const prevTick = lastTick;
        lastTick = e.current;
        if (p && isLoaded(p) && e.current > RESUME_FLOOR_SEC) {
          savePosition(historyKey(p.trackId, p.feedId), e.current);
        }
        // The real rate, not the stored preference: a speed change applied to
        // the element must move the lock-screen bar with it.
        setMediaPosition(e.current, e.duration, audio.playbackRate);
        /**
         * Running into the show's outro ends the episode as if the audio had:
         * marked heard, then the sleep timer, the queue and auto-next decide
         * what comes next. Paused first, so that when nothing does, the credits
         * do not keep playing behind a finished episode.
         */
        if (
          p &&
          isLoaded(p) &&
          !audio.paused &&
          !e.seek &&
          crossedOutro(prevTick, e.current, e.duration, trimFor(p.feedId))
        ) {
          noteUserIntent(false);
          pbPause();
          finishEpisode();
        }
        break;
      }
      case 'error':
        // Deliberately quiet: the recovery watchdog gets the same event and is
        // already re-resolving. Only `onGiveUp` below surfaces a failure, so a
        // survivable hiccup no longer paints a dead player.
        showsPlaying = false;
        setPlaybackState('paused');
        document.body.classList.remove('is-playing');
        break;
    }
  });
  // ── global keyboard shortcuts ─────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    // Alt/Cmd+arrow is the browser's Back/Forward and Cmd+arrow scrolls the
    // page; claiming them would make those shortcuts seek or skip a track.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!shortcutsApply(e)) return;
    // A key can also be sent to the document itself, which is inside nothing.
    const inside = (sel: string): boolean => e.target instanceof Element && !!e.target.closest(sel);
    // A box of text that scrolls by itself: these are the keys that read it.
    if (inside('[data-own-keys]')) return;
    // Space must activate a focused button (e.g. #npClose) or open a focused
    // <summary> (the sheet's notes), not toggle playback.
    if (e.key === ' ' && inside('button, [role="button"], a, summary')) return;
    // Transport keys follow what is PLAYING, so they keep working on Home,
    // Search and Library — they used to require the feed view to be open.
    if (!playing()) return;
    switch (e.key) {
      case ' ':
        e.preventDefault();
        togglePlay();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        seekRel(-settings().skipBack);
        break;
      case 'ArrowRight':
        e.preventDefault();
        seekRel(settings().skipForward);
        break;
      case 'ArrowUp':
        e.preventDefault();
        prev();
        break;
      case 'ArrowDown':
        e.preventDefault();
        next();
        break;
    }
  });

  // Language change → refresh translated status text (list dates/labels are
  // re-rendered by the views' own currentLang subscription).
  currentLang.subscribe(() => {
    const s = session();
    if (s.status.kind === 'ok') patch({ status: okStatus(s.episodes.length, s.limited, s.total) });
    else if (s.status.kind === 'loading')
      patch({ status: { kind: 'loading', message: t('status_loading') } });
  });

  /**
   * A mark changes what a row looks like and, under a state filter, whether it
   * belongs in the list at all — so marking an episode heard in the unplayed
   * view removes the row, which is what the filter means.
   */
  playedRevision.subscribe(() => {
    const s = session();
    if (!s.episodes.length) return;
    if (s.mode === 'all') bump();
    else refilter();
  });

  // A row changes when its download starts, ends or becomes the listener's. The
  // steps in between are only a number, which the list writes into place.
  let shownJobs = '';
  downloadJobs.subscribe((jobs) => {
    const next = [...jobs].map(([key, job]) => key + (job.ephemeral ? '' : '*')).join('\u0000');
    if (next === shownJobs) return;
    shownJobs = next;
    if (session().episodes.length) bump();
  });

  // Saved and deleted from elsewhere too: Library, Settings, the background
  // check, the clean-up after an episode is heard.
  downloadsRevision.subscribe(() => {
    const feedId = session().meta?.id;
    if (!feedId) return;
    void savedFor(feedId).then((copies) => {
      if (session().meta?.id === feedId) showDownloaded(idsOf(copies));
    });
  });

  feedSpeedRevision.subscribe(() => {
    const p = playing();
    if (p && audio.src) audio.playbackRate = speedFor(p.feedId);
  });

  /**
   * Settings change → re-emit, but only for the two the rows actually read.
   *
   * `bump()` makes the podcast view rebuild a row signature for every episode
   * in the archive, and this fired on *any* settings write — including
   * `volume`, which the slider writes on `input`, at pointer rate. Dragging it
   * with a 2000-episode feed open meant thousands of signature builds a second
   * for a control the list does not render. Font size and row height are CSS
   * custom properties on the root element, so they need no re-render at all.
   */
  let listPrefs = settingsRowKey(settings());
  settings.subscribe((S) => {
    const next = settingsRowKey(S);
    if (next === listPrefs) return;
    listPrefs = next;
    if (session().episodes.length) bump();
  });

  return {
    session,
    playing,
    openFeed,
    resumeLastPlayed,
    openAndPlay,
    retry,
    playEpisode(idx, autoplay) {
      playOnPaint = null; // chosen after whatever is still waiting for its show
      playEpisode(idx, autoplay);
    },
    next,
    prev,
    togglePlay,
    seekRel,
    toggleSort,
    setFilter,
    setFilterMode,
    togglePlayed,
    toggleQueued,
    downloadToggle,
    reset,
  };
}
