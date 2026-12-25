import type { Episode } from './types';

/**
 * Oldest-first: chronological when the feed actually carries dates, otherwise
 * the source order reversed (every source we use hands over newest-first).
 * Always a new array.
 *
 * The threshold matters. `some()` was enough to switch to date sorting, so a
 * feed where only a handful of items are dated sorted every undated one as
 * epoch 0 and scattered them to one end. A majority rule keeps a fully dated
 * feed chronological and leaves a sparsely dated one in source order.
 *
 * A season released all at once carries one date for every episode. Among equal
 * dates the feed's own numbering decides when every one of them has it, and
 * otherwise the source order reversed, the same as for an undated feed.
 *
 * Shared by the episode list and the new-episode sweep, which must agree on
 * what "newest" means.
 */
export function chronological(episodes: readonly Episode[]): Episode[] {
  // A date no parser reads (a localized weekday, say) is no date at all. As a
  // `NaN` it made the comparator inconsistent, and the sort then left a whole
  // unreadable feed in source order and displaced the readable items around a
  // single bad one.
  const keyed = episodes
    .map((e) => ({ e, t: e.releaseDate ? Date.parse(e.releaseDate) : NaN }))
    .reverse();
  const dated = keyed.reduce((n, k) => n + (Number.isNaN(k.t) ? 0 : 1), 0);
  if (dated * 2 > episodes.length) {
    const at = (k: { t: number }): number => (Number.isNaN(k.t) ? 0 : k.t);
    keyed.sort((a, b) => at(a) - at(b));
    const out: Episode[] = [];
    for (let i = 0, j = 0; i < keyed.length; i = j) {
      const first = keyed[i];
      while (j < keyed.length && first && at(keyed[j] ?? first) === at(first)) j++;
      const tied = keyed.slice(i, j).map((k) => k.e);
      if (tied.length > 1 && tied.every((e) => e.episode)) {
        tied.sort(
          (a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0),
        );
      }
      out.push(...tied);
    }
    return out;
  }
  return keyed.map((k) => k.e);
}
