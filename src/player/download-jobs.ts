/**
 * Downloads in flight.
 *
 * The download button used to set itself to an hourglass, disable itself, and
 * await the whole transfer. For a 150 MB episode on a hotel connection that is
 * several minutes of a page that says nothing and cannot be told to stop —
 * and if the listener navigated away, the only way to find out whether it had
 * worked was to come back and look.
 *
 * So a download is a job here: it has a percentage, it can be cancelled, and it
 * outlives the row that started it. The registry is a signal, which is what
 * lets a row repaint from wherever it is without the controller tracking which
 * rows are watching.
 */

import type { Episode } from '../feeds/types';
import { downloadOffline, type OfflineOutcome } from './offline';
import { signal } from '../state/signals';

export interface DownloadJob {
  /** Episode trackId. */
  id: string;
  feedId: string;
  title: string;
  received: number;
  /** 0 when the host declared no length, which some do not. */
  total: number;
  startedAt: number;
  /** Started by the app for itself. No row shows it until the listener asks for the episode. */
  ephemeral: boolean;
}

/**
 * In-flight jobs by show and episode: two shows can use the same episode id.
 * Replaced wholesale so the signal fires.
 */
export const downloadJobs = signal<ReadonlyMap<string, DownloadJob>>(new Map());

const keyOf = (episodeId: string, feedId: string): string => feedId + '\n' + episodeId;

const controllers = new Map<string, AbortController>();
const transfers = new Map<string, Promise<OfflineOutcome>>();

/**
 * A percentage is only worth painting when it moves. Chunks arrive dozens of
 * times a second and each one would otherwise rebuild a row.
 */
const PROGRESS_STEP = 0.01;

function publish(next: Map<string, DownloadJob>): void {
  downloadJobs.set(next);
}

function patch(key: string, fields: Partial<DownloadJob>): void {
  const current = downloadJobs().get(key);
  if (!current) return;
  const next = new Map(downloadJobs());
  next.set(key, { ...current, ...fields });
  publish(next);
}

function drop(key: string): void {
  if (!downloadJobs().has(key)) return;
  const next = new Map(downloadJobs());
  next.delete(key);
  publish(next);
}

/** The job for this show's episode, or any show's when none is named. */
export function jobFor(episodeId: string, feedId?: string): DownloadJob | undefined {
  for (const job of downloadJobs().values()) {
    if (job.id === episodeId && (feedId === undefined || job.feedId === feedId)) return job;
  }
  return undefined;
}

/** True for a download the listener asked for; a prefetch in flight is not one. */
export function isDownloading(episodeId: string, feedId?: string): boolean {
  return jobFor(episodeId, feedId)?.ephemeral === false;
}

/** 0–1, or null while the host has not said how big the episode is. */
export function jobFraction(episodeId: string, feedId?: string): number | null {
  const job = jobFor(episodeId, feedId);
  if (!job || job.total <= 0) return null;
  return Math.min(1, job.received / job.total);
}

/**
 * Start a download and register it. Resolves with the outcome, which is what
 * the caller reports; the job is removed either way.
 *
 * A second call for an episode already downloading is ignored rather than
 * starting a second transfer of the same bytes. Asking for one that prefetch is
 * fetching takes that transfer over instead.
 */
export async function startDownload(
  ep: Episode,
  feedId: string,
  opts: { ephemeral?: boolean } = {},
): Promise<OfflineOutcome | 'already'> {
  const id = String(ep.trackId);
  if (!id) return 'no-url';
  const key = keyOf(id, feedId);
  const current = downloadJobs().get(key);
  if (current) {
    if (!current.ephemeral || opts.ephemeral) return 'already';
    patch(key, { ephemeral: false });
    const outcome = (await transfers.get(key)) ?? 'failed';
    // Stored as prefetch's copy; this call makes it the listener's.
    return outcome === 'ok' ? downloadOffline(ep, feedId) : outcome;
  }

  const controller = new AbortController();
  controllers.set(key, controller);
  const next = new Map(downloadJobs());
  next.set(key, {
    id,
    feedId,
    title: ep.trackName || '',
    received: 0,
    total: 0,
    startedAt: Date.now(),
    ephemeral: opts.ephemeral === true,
  });
  publish(next);

  let painted = false;
  let lastPainted = 0;
  try {
    const transfer = downloadOffline(ep, feedId, {
      ...(opts.ephemeral ? { ephemeral: true } : {}),
      signal: controller.signal,
      onProgress: ({ received, total }) => {
        const fraction = total > 0 ? received / total : 0;
        // Always publish the first chunk (so "0%" becomes a real number) and
        // the total, then only on a visible step. With no declared length the
        // fraction never moves — the row shows "…" throughout — so after the
        // first chunk there is nothing to publish. It used to publish every
        // chunk then, re-rendering the list dozens of times a second.
        if (painted && fraction - lastPainted < PROGRESS_STEP) return;
        painted = true;
        lastPainted = fraction;
        patch(key, { received, total });
      },
    });
    transfers.set(key, transfer);
    return await transfer;
  } finally {
    controllers.delete(key);
    transfers.delete(key);
    drop(key);
  }
}

/** Ask an in-flight download to stop. Silent when there is nothing running. */
export function cancelDownload(episodeId: string, feedId?: string): boolean {
  const job = jobFor(episodeId, feedId);
  const controller = job && controllers.get(keyOf(job.id, job.feedId));
  if (!controller) return false;
  controller.abort();
  return true;
}

/** Cancel everything — used when the whole download store is cleared. */
export function cancelAllDownloads(): void {
  for (const controller of controllers.values()) controller.abort();
}
