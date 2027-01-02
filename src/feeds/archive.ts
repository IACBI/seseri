/**
 * The full archive for a show opened through Apple.
 *
 * Apple's lookup endpoint does not return a show's episodes — it returns a
 * slice of them, and it does not say so. Measured 2026-07-30: The Daily reports
 * `trackCount` 2676 and hands back 41; Radiolab reports 859 and hands back 200.
 * Asking for a higher `limit` changes nothing. So for the shows people actually
 * listen to, opening the podcast showed about 1.5% of it, and the only honest
 * thing the UI could do was admit it ("41 episodes · of 2676 in the archive").
 *
 * The archive is right there in the show's own RSS feed, whose URL Apple gives
 * us in the same response (`feedUrl`). What kept the app from using it is that
 * the two sources name the same episode differently — Apple's numeric
 * `trackId` versus the feed's `<guid>` — so switching sources orphans every
 * resume position, every queued item and every downloaded file.
 *
 * This module is that migration. The join key is the enclosure URL, which both
 * sources carry and which identifies the audio rather than the catalogue entry.
 *
 * Two deliberate limits:
 *
 *   - The feed keeps its Apple identity (`meta.id` stays the numeric id), so
 *     subscriptions, the last-played pointer, the feed cache key and queued
 *     items all keep working. Only the per-episode ids move.
 *   - It only replaces Apple's list when the feed's own is longer. Where Apple
 *     already returned everything, the feed is read for the show's extras only
 *     (see `resolve.ts`).
 */

import type { Episode } from './types';
import { episodeIdOf, ownedBy, remapDownload } from '../player/offline';
import { listDownloads } from '../storage/db';
import { historyKey } from '../storage/history-key';
import { remapHistory } from '../storage/played';
import { remapLastPlayed } from '../storage/progress';
import { remapQueueIds } from '../state/queue';

/**
 * Enclosure URLs are the join key, but the two sources do not always spell
 * them identically: tracking prefixes and analytics parameters get added and
 * removed over time. So a match on the whole address is tried first, and one on
 * the address without its query string second, which is usually the part that
 * names the file. Not always: `play.php?ep=12` differs from `?ep=13` in nothing
 * else, so the short form only counts where one file answers to it.
 */
function audioKey(url: string): string {
  // Scheme differences are not identity either.
  return url.toLowerCase().replace(/^https?:\/\//, '');
}

function pathKey(audio: string): string {
  const q = audio.indexOf('?');
  return q === -1 ? audio : audio.slice(0, q);
}

/** Path → the one full key that has it, or null when several do. */
function solePaths(episodes: readonly Episode[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const ep of episodes) {
    const audio = audioKey(ep.episodeUrl || '');
    if (!audio) continue;
    const path = pathKey(audio);
    const cur = out.get(path);
    out.set(path, cur === undefined || cur === audio ? audio : null);
  }
  return out;
}

export type IdPair = readonly [from: string, to: string];

/**
 * Episode id pairs to migrate: Apple's id → the feed's id, for every episode
 * both lists describe. Pairs where the id is unchanged are left out, and so is
 * one whose id names a different episode in the other list: these run again on
 * every open, and would then move that episode's history as well.
 */
export function buildEpisodeRemap(apple: readonly Episode[], archive: readonly Episode[]): IdPair[] {
  const byAudio = new Map<string, string>();
  for (const ep of apple) {
    const key = audioKey(ep.episodeUrl || '');
    const id = String(ep.trackId ?? '');
    // First one wins: a duplicate enclosure in the lookup response is a
    // catalogue artefact, and guessing between them would migrate at random.
    if (key && id && !byAudio.has(key)) byAudio.set(key, id);
  }

  const appleIds = new Set(apple.map((ep) => String(ep.trackId ?? '')));
  const archiveIds = new Set(archive.map((ep) => String(ep.trackId ?? '')));
  const applePaths = solePaths(apple);
  const archivePaths = solePaths(archive);
  const pairs: IdPair[] = [];
  const seen = new Set<string>();
  for (const ep of archive) {
    const key = audioKey(ep.episodeUrl || '');
    const to = String(ep.trackId ?? '');
    const path = pathKey(key);
    const short = archivePaths.get(path) ? applePaths.get(path) : undefined;
    const from = byAudio.get(key) ?? (short ? byAudio.get(short) : undefined);
    if (!from || !to || from === to || seen.has(from)) continue;
    if (appleIds.has(to) || archiveIds.has(from)) continue;
    seen.add(from);
    pairs.push([from, to]);
  }
  return pairs;
}

export interface MigrationReport {
  positions: number;
  queued: number;
  downloads: number;
  lastPlayed: boolean;
}

type RemapListener = (feedId: string, pairs: readonly IdPair[]) => void;
const remapListeners: RemapListener[] = [];

/**
 * For stores this module cannot import: the new-episode list sits above
 * `resolve.ts`, which imports this file.
 */
export function onEpisodeRemap(fn: RemapListener): void {
  remapListeners.push(fn);
}

/**
 * Move everything keyed on an episode id onto the archive's ids.
 *
 * Order matters only in that nothing here can partially corrupt a store: each
 * helper either moves an entry or leaves it, and every one of them is safe to
 * run twice — the second pass finds nothing at the old id.
 */
export async function applyEpisodeRemap(
  feedId: string,
  pairs: readonly IdPair[],
): Promise<MigrationReport> {
  const report: MigrationReport = { positions: 0, queued: 0, downloads: 0, lastPlayed: false };
  if (!pairs.length) return report;

  // An id of Apple's may have been used on its own or with the show.
  report.positions = remapHistory(
    pairs.flatMap(([from, to]) => {
      const key = historyKey(to, feedId);
      return [[from, key] as const, [historyKey(from, feedId), key] as const];
    }),
  );
  report.lastPlayed = remapLastPlayed(feedId, pairs);
  report.queued = remapQueueIds(feedId, pairs);
  for (const fn of remapListeners) fn(feedId, pairs);

  // Listed once: asking `remapDownload` about every pair is an IndexedDB read
  // each, on every open of a show, to learn that most were never downloaded.
  const downloaded = new Set(
    (await listDownloads()).filter((d) => ownedBy(d, feedId)).map(episodeIdOf),
  );
  for (const [from, to] of pairs) {
    if (downloaded.has(from) && (await remapDownload(from, to, feedId))) report.downloads++;
  }
  return report;
}
