/**
 * Stands in for the address of a paid feed in the address bar.
 *
 * That address holds the subscriber's key. As `?rss=` it stayed in the
 * browser's history (which browsers sync between devices), showed in every
 * screenshot, and went to the web server on each reload. The entry carries a
 * random key instead, and the list that turns it back into the feed is stored
 * in this browser only: it is in neither the backup file nor cross-device sync.
 */

import { carriesCredential } from '../feeds/credential-url';
import { feedIdOf, requestFromFeedId } from '../feeds/feed-id';
import type { FeedRequest } from '../feeds/types';
import { local } from '../storage/local';

interface PrivateLink {
  key: string;
  feedId: string;
}

const LINKS_KEY = 'pp_private_links';
/** Past this the feed opened longest ago loses its key. */
const MAX_LINKS = 100;

/** Holds the list only while it cannot be stored (private mode, a full disk). */
let unstored: PrivateLink[] = [];

function storedLinks(): PrivateLink[] {
  const list = local.get<unknown>(LINKS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter(
    (v: Partial<PrivateLink> | null): v is PrivateLink =>
      typeof v?.key === 'string' && typeof v.feedId === 'string',
  );
}

const links = (): PrivateLink[] => (unstored.length ? unstored : storedLinks());

function randomKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The key to show for this feed, or null when its address may be shown. */
export function privateKeyFor(req: FeedRequest): string | null {
  if (req.kind !== 'rss' || !carriesCredential(req.url)) return null;
  const feedId = feedIdOf(req);
  const known = links();
  const link = known.find((l) => l.feedId === feedId) ?? { key: randomKey(), feedId };
  if (known[0] === link) return link.key;
  const next = [link, ...known.filter((l) => l !== link)].slice(0, MAX_LINKS);
  local.set(LINKS_KEY, next);
  unstored = storedLinks()[0]?.key === link.key ? [] : next;
  return link.key;
}

/** The feed behind a key, or null where this browser does not know it. */
export function privateFeed(key: string): FeedRequest | null {
  const link = links().find((l) => l.key === key);
  return link ? requestFromFeedId(link.feedId) : null;
}
