/**
 * The name an episode's position and marks are kept under.
 *
 * An RSS id is whatever the publisher wrote in `<guid>`. Most are addresses or
 * random and name one episode in the world, and those stay as they are: the same
 * show followed by its Apple id on one device and by its feed on another then
 * goes on sharing its history. The rest ("1", "episode-12", a date) are only
 * unique within their own show, so they carry it.
 *
 * Every device has to reach the same answer without asking, so this looks at the
 * id alone, never at what is stored. Sync and backups treat the result as one
 * more opaque id, which is why neither format has changed.
 */

/** An address or tag URI, Apple's own number, a UUID, a long hash. */
const NAMES_ONE_EPISODE = [
  /:\/\//,
  /^tag:/i,
  /^1000\d{9}$/,
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  /^(?=\d*[a-f])[0-9a-f]{24,}$/i,
];

export function historyKey(episodeId: string, feedId: string): string {
  if (!episodeId || !feedId) return episodeId;
  // A line break in the id could make it spell another show's key.
  const alone = !episodeId.includes('\n') && NAMES_ONE_EPISODE.some((re) => re.test(episodeId));
  return alone ? episodeId : feedId + '\n' + episodeId;
}

/** The id inside a key that names its show, which is what older versions wrote. */
export function plainId(key: string): string | undefined {
  const at = key.indexOf('\n');
  return at < 0 ? undefined : key.slice(at + 1);
}
