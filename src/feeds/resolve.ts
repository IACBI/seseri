import type { Episode, FeedRequest, ResolvedFeed } from './types';
import { getCachedFeed } from '../storage/db';
import { applyEpisodeRemap, buildEpisodeRemap } from './archive';
import { lookupPodcast } from './itunes';
import { fetchParsedFeed, fetchTextProxied } from './proxy-chain';
import { parseRss } from './rss-parser';

export interface ResolveOptions {
  signal?: AbortSignal;
  /**
   * False skips reading the feed of a complete Apple listing just for the
   * show's description and type. The background sweep wants new episodes
   * only, and would otherwise fetch every such subscription's feed each pass.
   */
  showExtras?: boolean;
  /**
   * Called once there is a list to show whatever happens next. What is still
   * being read after that has a deadline of its own, so the caller can stop
   * timing the request.
   */
  onListed?: () => void;
}

/** Episodes and channel metadata from a feed URL, however we can get them. */
interface FeedContents {
  name: string;
  artist: string;
  art: string;
  episodes: Episode[];
  /** True when the list arrived without show notes (see episode-notes.ts). */
  notesDeferred: boolean;
  /** Episodes the feed contains; more than `episodes.length` when partial. */
  total: number;
  about?: string;
  serial?: boolean;
}

/** The show-level extras, checked: the Worker's JSON is input like any other. */
function showExtras(about: unknown, serial: unknown): Pick<FeedContents, 'about' | 'serial'> {
  return {
    ...(typeof about === 'string' && about ? { about } : {}),
    ...(serial === true ? { serial: true } : {}),
  };
}

/**
 * Fetch and parse a feed URL.
 *
 * Preferred route is the Worker's `/v1/parse`: it parses at the edge and sends
 * compact JSON, so an archive that is tens of megabytes of XML never reaches
 * the device and no DOM is built here. `fetchParsedFeed` answers null — rather
 * than throwing — whenever that route cannot serve (no Worker configured, one
 * that is down, or one deployed before `/v1/parse` existed), and the raw XML
 * path below is the one the app has always had.
 */
async function loadFeedUrl(url: string, opts: ResolveOptions): Promise<FeedContents> {
  const parsedByWorker = await fetchParsedFeed(url, opts.signal);
  if (parsedByWorker) {
    const { name, artist, art, about, serial } = parsedByWorker.meta;
    return {
      name,
      artist,
      art,
      ...showExtras(about, serial),
      episodes: parsedByWorker.episodes,
      notesDeferred: true,
      total: Math.max(parsedByWorker.total, parsedByWorker.episodes.length),
    };
  }
  const xml = await fetchTextProxied(url, opts.signal);
  const parsed = parseRss(xml);
  return {
    name: parsed.title,
    artist: parsed.author,
    art: parsed.art,
    ...showExtras(parsed.about, parsed.serial),
    episodes: parsed.episodes,
    notesDeferred: false,
    total: parsed.episodes.length,
  };
}

/**
 * How long a complete Apple listing waits for its feed. The feed is read only
 * for the show's description and type there, so a slow host must not hold the
 * page: past this the show opens without them, as it did before.
 */
const EXTRAS_DEADLINE_MS = 4000;

/**
 * How long a truncated Apple listing waits for the feed that has the rest. It
 * covers both of the Worker's routes; past it the archive as last stored, or
 * Apple's own slice, is better than an error over a list already in hand.
 */
const ARCHIVE_DEADLINE_MS = 20_000;

/**
 * The show's own feed, or null when it cannot be read.
 *
 * Everything here is best-effort on purpose: a feed host that is down, a feed
 * that no longer parses, or public proxies the user has not opted into must
 * leave the listener with Apple's list rather than with an error. An abort is
 * the user moving on and propagates; running out of `deadlineMs` does not.
 */
async function readArchive(
  feedUrl: string,
  opts: ResolveOptions,
  deadlineMs: number,
): Promise<FeedContents | null> {
  if (opts.signal?.aborted) throw new DOMException('aborted', 'AbortError');
  /**
   * Raced rather than only aborted, so the page is released on the deadline
   * whatever the request does. The abort still goes out, to free the connection.
   */
  const ctrl = new AbortController();
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let forward: (() => void) | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      ctrl.abort();
      resolve(null);
    }, deadlineMs);
  });
  const movedOn = new Promise<never>((_, reject) => {
    forward = () => {
      ctrl.abort();
      reject(new DOMException('aborted', 'AbortError'));
    };
    opts.signal?.addEventListener('abort', forward, { once: true });
  });
  const read = loadFeedUrl(feedUrl, { signal: ctrl.signal }).catch((e: unknown) => {
    if (!expired && (e as Error).name === 'AbortError') throw e;
    return null;
  });
  try {
    return await Promise.race([read, deadline, movedOn]);
  } finally {
    clearTimeout(timer);
    if (forward) opts.signal?.removeEventListener('abort', forward);
    // Whichever lost the race must not surface as an unhandled rejection.
    read.catch(() => undefined);
    movedOn.catch(() => undefined);
  }
}

/**
 * Replace a truncated Apple listing with the show's own archive, when the
 * archive is longer. The only outcome that changes the list is a longer
 * archive we could actually read.
 */
async function withFullArchive(
  apple: { meta: ResolvedFeed['meta']; episodes: Episode[]; total: number },
  archive: FeedContents,
): Promise<ResolvedFeed | null> {
  if (archive.episodes.length <= apple.episodes.length) return null;

  // The same episode is a numeric `trackId` to Apple and a `<guid>` in the
  // feed, so every saved position, queued item and downloaded file has to move
  // with it. The feed keeps its Apple id, so subscriptions and the last-played
  // pointer keep working.
  const pairs = buildEpisodeRemap(apple.episodes, archive.episodes);
  if (pairs.length) await applyEpisodeRemap(apple.meta.id, pairs);

  return {
    // Apple's own name and artwork are better curated than most feeds'; the
    // feed only supplies what Apple did not.
    meta: {
      id: apple.meta.id,
      name: apple.meta.name || archive.name,
      artist: apple.meta.artist || archive.artist,
      art: apple.meta.art || archive.art,
      ...(apple.meta.feedUrl ? { feedUrl: apple.meta.feedUrl } : {}),
    },
    episodes: archive.episodes,
    // A slice only if even the feed's own archive could not be read whole.
    limited: archive.total > archive.episodes.length,
    total: archive.total,
    ...(archive.notesDeferred ? { notesDeferred: true } : {}),
    ...showExtras(archive.about, archive.serial),
  };
}

/**
 * The archive as this device last read it, for when the feed cannot be read now.
 *
 * Falling back to Apple's slice does not only shorten the list. It renames every
 * episode, so positions, marks and downloads stop matching, and it replaces the
 * cached archive, which is what the show opens from offline. Episodes released
 * since the copy was stored go in front, under Apple's ids until it is read again.
 */
async function storedArchive(
  id: string,
  apple: readonly Episode[],
): Promise<FeedContents | null> {
  const feed = (await getCachedFeed(id))?.feed;
  if (!feed || feed.episodes.length <= apple.length) return null;
  const stored = new Set(feed.episodes.map((e) => String(e.trackId)));
  const renamed = new Set(buildEpisodeRemap(apple, feed.episodes).map(([from]) => from));
  const latest = feed.episodes.reduce((t, e) => Math.max(t, Date.parse(e.releaseDate) || 0), 0);
  const newer = apple.filter(
    (e) =>
      Date.parse(e.releaseDate) > latest && !stored.has(e.trackId) && !renamed.has(e.trackId),
  );
  const episodes = [...newer, ...feed.episodes];
  return {
    name: feed.meta.name,
    artist: feed.meta.artist,
    art: feed.meta.art,
    episodes,
    notesDeferred: feed.notesDeferred === true,
    total: Math.max(episodes.length, (feed.total ?? 0) + newer.length),
    ...showExtras(feed.about, feed.serial),
  };
}

/** One entry point for every feed source. */
export async function resolveFeed(req: FeedRequest, opts: ResolveOptions): Promise<ResolvedFeed> {
  switch (req.kind) {
    case 'itunes': {
      const { meta, episodes, limited, total, feedUrl } = await lookupPodcast(req.id, opts.signal);
      const apple: ResolvedFeed = { meta, episodes, limited, ...(total ? { total } : {}) };
      if (!feedUrl || (!limited && opts.showExtras === false)) return apple;
      opts.onListed?.();
      // Apple's listing carries neither the show's description nor whether it
      // is a serial, and "by podcast" ordering needs the latter, so the feed is
      // read even when Apple's list is complete — on a deadline then, since
      // the list itself does not depend on it.
      const archive =
        (await readArchive(
          feedUrl,
          opts,
          limited ? ARCHIVE_DEADLINE_MS : EXTRAS_DEADLINE_MS,
        )) ??
        (limited ? await storedArchive(meta.id, episodes) : null);
      if (!archive) return apple;
      if (limited) {
        const full = await withFullArchive({ meta, episodes, total }, archive);
        if (full) return full;
      }
      return { ...apple, ...showExtras(archive.about, archive.serial) };
    }
    case 'rss': {
      const contents = await loadFeedUrl(req.url, opts);
      return {
        meta: {
          id: 'rss:' + req.url,
          name: contents.name,
          artist: contents.artist,
          art: contents.art,
        },
        episodes: contents.episodes,
        limited: contents.total > contents.episodes.length,
        ...(contents.total > contents.episodes.length ? { total: contents.total } : {}),
        ...(contents.notesDeferred ? { notesDeferred: true } : {}),
        ...showExtras(contents.about, contents.serial),
      };
    }
  }
}
