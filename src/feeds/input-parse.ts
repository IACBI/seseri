import type { FeedRequest } from './types';

/** `scheme://…`, or one of the schemes that are written without the slashes. */
const HAS_SCHEME = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:javascript|data|file|feed|mailto):)/i;
/** `host.tld/path` with the scheme left off, as address bars show it. */
const BARE_ADDRESS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?\/\S*$/i;

const isAppleHost = (host: string): boolean => /(?:^|\.)apple\.com$/i.test(host);

/** Apple podcast id from a pasted URL ("...id123456789") or a bare number. */
export function extractItunesId(s: string): string | null {
  const text = s.trim();
  if (HAS_SCHEME.test(text)) {
    // `/shows/id1234567/rss.xml` is a path like any other on somebody else's
    // server: only Apple's own addresses carry Apple's ids.
    try {
      if (!isAppleHost(new URL(text).hostname)) return null;
    } catch {
      return null;
    }
  }
  // `id` has to start a path segment or the string: matched anywhere, the tail
  // of "guid" took a feed URL's digits for an Apple id, and a longer number
  // was cut down to twelve of them.
  const m = text.match(/(?:^|[^a-zA-Z0-9])id(\d{6,12})(?!\d)/);
  if (m?.[1]) return m[1];
  if (/^\d{6,12}$/.test(text)) return text;
  return null;
}

/** Classify free-form search-box input into a directly-loadable request. */
export function parseDirectInput(raw: string): FeedRequest | null {
  const text = raw.trim();
  const address = BARE_ADDRESS.test(text) ? 'https://' + text : text;
  const id = extractItunesId(address);
  if (id) return { kind: 'itunes', id };
  // https only, matching the enclosure rule in rss-parser and the CSP.
  if (/^https:\/\//i.test(address)) return { kind: 'rss', url: address };
  return null;
}

/**
 * True for an address this app will not open.
 *
 * A search term goes to Apple, and to public proxies when Apple cannot be
 * reached. An `http://` feed address used to be treated as one, and a paid
 * feed's address holds the subscriber's key.
 */
export function isUnsupportedAddress(raw: string): boolean {
  return HAS_SCHEME.test(raw.trim()) && parseDirectInput(raw) === null;
}
