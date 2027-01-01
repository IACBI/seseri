/**
 * Network layer for feed/API access.
 * Order of preference: own Worker (VITE_API_BASE, added in P4) → public CORS
 * proxies raced in parallel. Every attempt has its own timeout so a hanging
 * proxy never blocks a load (legacy behavior preserved).
 */

import { settings } from '../state/settings';
import type { Episode } from './types';
import { carriesCredential, PRIVATE_FEED_ERROR } from './credential-url';

export type ProxyFn = (url: string) => string;

/**
 * Thrown when the Worker could not answer and the third-party proxy fallback
 * is switched off (the default). Recognised by the UI so it can explain the
 * setting instead of showing a generic network failure.
 */
export const PROXIES_DISABLED_ERROR = 'proxies-disabled';

/**
 * True when the user has opted into the third-party CORS proxies. They are off
 * by default: three operators are raced for every feed, so each of them learns
 * what the user listens to, and whichever answers first decides what the app
 * parses — enclosure URLs included.
 */
function publicProxiesAllowed(): boolean {
  return settings().allowPublicProxies;
}

/** Public CORS proxies (feeds rarely send CORS headers themselves). */
export const RSS_PROXIES: ProxyFn[] = [
  (u) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u),
  (u) => 'https://api.codetabs.com/v1/proxy/?quest=' + encodeURIComponent(u),
  (u) => 'https://corsproxy.io/?url=' + encodeURIComponent(u),
];

/** Own backend (Cloudflare Worker) — empty string disables it. */
export const API_BASE: string = (import.meta.env?.VITE_API_BASE ?? '').replace(/\/+$/, '');

function abortError(): DOMException {
  return new DOMException('aborted', 'AbortError');
}

/**
 * fetch with a per-attempt timeout linked to an outer signal.
 *
 * The timeout covers reaching a response: a long archive on a slow line may
 * take longer than that to read, and is still arriving. The outer signal stays
 * linked while the body is read, or a host that stalls half-way could not be
 * given up on at all, by the listener moving on or by the sweep's deadline.
 */
export function fetchWithTimeout(
  url: string,
  outerSignal: AbortSignal | undefined,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<Response> {
  const ctrl = new AbortController();
  if (outerSignal?.aborted) ctrl.abort();
  outerSignal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  const to = setTimeout(() => ctrl.abort(), timeoutMs);
  return fetch(url, {
    ...init,
    signal: ctrl.signal,
    credentials: 'omit',
    mode: 'cors',
  }).finally(() => clearTimeout(to));
}

/**
 * How long each of the Worker's routes has to start answering. Together they
 * stay well inside the time a page or a sweep gives the whole chain: the later
 * routes are there for a Worker that hangs, and used to be given up on before
 * their turn came.
 */
const PARSE_TIMEOUT_MS = 12_000;
const FEED_TIMEOUT_MS = 6000;
const ITUNES_TIMEOUT_MS = 4000;
/** The same for Apple itself, and for each proxy tried after it. */
const APPLE_TIMEOUT_MS = 8000;

/** Longest the Worker's request to come back later is believed for. */
const MAX_BUSY_MS = 90_000;
let busyUntil = 0;

/** How long until the Worker takes requests from this device again; 0 when it does now. */
export function workerBusyMs(): number {
  return Math.max(0, busyUntil - Date.now());
}

/** Ask the Worker, and remember it when it says this device has asked too often. */
async function askWorker(
  path: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Response> {
  const res = await fetchWithTimeout(API_BASE + path, signal, timeoutMs);
  if (res.status === 429) {
    const seconds = Number(res.headers.get('retry-after')) || 60;
    busyUntil = Date.now() + Math.min(seconds * 1000, MAX_BUSY_MS);
  }
  return res;
}

/** What `/v1/parse` answers with: the feed, already parsed, minus the bulk. */
export interface ParsedFeedResponse {
  /** `about` and `serial` are absent from a Worker deployed before they existed. */
  meta: { name: string; artist: string; art: string; about?: unknown; serial?: unknown };
  /** Episodes the feed contains, whatever slice was returned. */
  total: number;
  offset: number;
  episodes: Episode[];
}

/**
 * Ask the Worker to parse the feed and hand back JSON.
 *
 * Returns null — rather than throwing — whenever this route cannot answer, so
 * the caller falls through to the raw-XML path it has always had. That covers
 * a build with no Worker configured, a Worker that is down, and an older
 * Worker deployment that has no `/v1/parse` yet (it answers 404).
 *
 * Show notes are left out by default. They are most of a feed's bytes and none
 * of a list's content: The Daily's archive is 1.31 MB of brotli as XML and
 * 0.28 MB as a notes-free JSON list. `fetchEpisodeNotes` fills in the one
 * episode that is about to be read.
 */
export async function fetchParsedFeed(
  url: string,
  signal?: AbortSignal,
  {
    notes = false,
    perTimeout = PARSE_TIMEOUT_MS,
  }: { notes?: boolean; perTimeout?: number } = {},
): Promise<ParsedFeedResponse | null> {
  if (!API_BASE) return null;
  if (signal?.aborted) throw abortError();
  const page = async (offset: number): Promise<ParsedFeedResponse | null> => {
    try {
      const res = await askWorker(
        `/v1/parse?url=${encodeURIComponent(url)}${notes ? '' : '&notes=0'}` +
          (offset ? `&offset=${offset}` : ''),
        signal,
        perTimeout,
      );
      if (!res.ok) return null;
      const body = (await res.json()) as ParsedFeedResponse;
      return body && Array.isArray(body.episodes) ? body : null;
    } catch (e) {
      if (signal?.aborted) throw e;
      return null;
    }
  };

  const first = await page(0);
  // A 200 with nothing in it is not an answer; let the XML path try.
  if (!first?.episodes.length) return null;

  /**
   * The Worker answers at most 5000 episodes a response, and the rest used to
   * be dropped without a word: the list simply ended, and nothing said it was
   * part of a longer archive. The remainder is fetched a page at a time from
   * the document the Worker already parsed and cached. A page that fails ends
   * the walk, and `total` then tells the caller the list is partial.
   */
  const episodes = first.episodes.slice();
  const total = Math.max(first.total || 0, episodes.length);
  while (episodes.length < Math.min(total, MAX_PARSED_EPISODES)) {
    const next = await page(episodes.length);
    if (!next?.episodes.length) break;
    episodes.push(...next.episodes);
  }
  return { ...first, offset: 0, total, episodes: episodes.slice(0, MAX_PARSED_EPISODES) };
}

/**
 * Ceiling on an archive fetched a page at a time. Far past any real show (the
 * longest-running daily podcasts are in the low thousands), and low enough
 * that a feed claiming a million items cannot keep the client paging forever.
 */
const MAX_PARSED_EPISODES = 20_000;

/**
 * The show notes for a single episode, from the document the Worker has
 * already parsed and cached. `''` when there are none; null when that could not
 * be found out, which is worth asking again.
 */
export async function fetchEpisodeNotes(
  url: string,
  trackId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!API_BASE || !trackId) return '';
  try {
    const res = await askWorker(
      `/v1/parse?url=${encodeURIComponent(url)}&notesFor=${encodeURIComponent(trackId)}`,
      signal,
      10000,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as ParsedFeedResponse;
    return body?.episodes?.[0]?.description ?? '';
  } catch {
    return null;
  }
}

/**
 * Fetch a text feed. Worker first (when configured), then all public proxies
 * in parallel — first non-empty body wins.
 */
export async function fetchTextProxied(
  url: string,
  outerSignal?: AbortSignal,
  perTimeout = 15000,
): Promise<string> {
  if (outerSignal?.aborted) throw abortError();

  if (API_BASE) {
    try {
      const res = await askWorker(
        `/v1/feed?url=${encodeURIComponent(url)}`,
        outerSignal,
        Math.min(perTimeout, FEED_TIMEOUT_MS),
      );
      if (res.ok) {
        const txt = await res.text();
        if (txt.trim()) return txt;
      }
    } catch (e) {
      if (outerSignal?.aborted) throw e;
      // Worker down → fall through to public proxies
    }
  }

  // A credential-bearing feed URL must never reach a public proxy operator —
  // and all three are raced in parallel, so it would leak to three at once.
  if (carriesCredential(url)) throw new Error(PRIVATE_FEED_ERROR);
  if (!publicProxiesAllowed()) throw new Error(PROXIES_DISABLED_ERROR);

  // The losers are cancelled once one proxy has answered: left running, each
  // went on downloading the whole feed — megabytes for a long archive — only
  // for the body to be thrown away.
  const race = new AbortController();
  const onOuterAbort = (): void => race.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  const attempts = RSS_PROXIES.map((proxy) =>
    fetchWithTimeout(proxy(url), race.signal, perTimeout)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((txt) => {
        if (!txt || !txt.trim()) throw new Error('empty response');
        return txt;
      }),
  );
  try {
    return await Promise.any(attempts);
  } catch {
    if (outerSignal?.aborted) throw abortError();
    throw new Error('fetch failed');
  } finally {
    outerSignal?.removeEventListener('abort', onOuterAbort);
    race.abort();
  }
}

/**
 * How long to go straight to Apple after the Worker reports that Apple refused
 * it. Long enough that a session stops paying for the detour, short enough
 * that the Worker — and its edge cache — come back soon after Apple relents.
 */
export const ITUNES_BYPASS_MS = 30 * 60 * 1000;

/** Until when iTunes calls skip the Worker; 0 while they go through it. */
let itunesBypassUntil = 0;

/**
 * True when the Worker's answer means Apple will not talk to the Worker, as
 * opposed to anything being wrong with this request.
 *
 * Apple has refused requests from Cloudflare's egress outright (`upstream 403`
 * on lookups, `upstream 429` on search), and every iTunes call then paid a
 * round trip to the Worker before falling back to Apple directly. A 429 of the
 * Worker's own rate limit means the same thing for the next minute and more.
 * A Worker that cannot be reached at all, or that rejects the URL, is not
 * remembered: that is not Apple's verdict, and it may be gone next time.
 */
async function appleRefusedWorker(res: Response): Promise<boolean> {
  if (res.status === 429) return true;
  if (res.status !== 502) return false;
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === 'string' && /^upstream 4\d\d$/.test(body.error);
  } catch {
    return false;
  }
}

/**
 * Fetch JSON from the iTunes API, working around its CDN CORS bug: responses
 * are cached without varying on Origin, so a cache-busting param forces a
 * fresh, correctly-attributed response. Worker (P4) → direct → proxies.
 */
export async function itunesFetch<T = unknown>(url: string, signal?: AbortSignal): Promise<T> {
  const bust =
    url +
    (url.includes('?') ? '&' : '?') +
    '_cb=' +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 8);

  if (API_BASE && Date.now() >= itunesBypassUntil) {
    try {
      const res = await askWorker(
        `/v1/itunes?url=${encodeURIComponent(url)}`,
        signal,
        ITUNES_TIMEOUT_MS,
      );
      if (res.ok) return (await res.json()) as T;
      if (await appleRefusedWorker(res)) itunesBypassUntil = Date.now() + ITUNES_BYPASS_MS;
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }

  const ask = async (address: string): Promise<T> => {
    const res = await fetchWithTimeout(address, signal, APPLE_TIMEOUT_MS, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  let failure: unknown;
  for (const address of [bust, ...RSS_PROXIES.map((proxy) => proxy(bust))]) {
    if (address !== bust && !publicProxiesAllowed()) break;
    try {
      return await ask(address);
    } catch (e) {
      if (signal?.aborted) throw e;
      failure ??= e;
    }
  }
  // The attempt ran out of time, which callers must not take for their own abort.
  if ((failure as Error).name === 'AbortError') throw new DOMException('timeout', 'TimeoutError');
  throw failure;
}
