/**
 * Playback recovery — the watchdog that keeps a backgrounded episode alive.
 *
 * Streaming an episode is a series of range requests, and any one of them can
 * fail: the CDN drops the connection, the phone's radio is asleep and the
 * request times out, the network changes mid-listen. The element's answer to
 * all of that is to fire `stalled`, then `error`, and stop forever.
 *
 * That is how playback dies with the screen off. Nothing in the element or the
 * Media Session retries, so this module is the retry. It distinguishes a pause
 * the USER asked for from one the network imposed, and only ever resumes
 * something that was meant to be playing.
 */

import { audio, onEngine, pbPlay } from './engine';

export interface RecoveryHooks {
  /** Fresh playable URL for whatever is loaded now, or null when unresolvable. */
  reresolve: () => Promise<string | null>;
  /** Load `url` and continue from `positionSec`. Owns blob bookkeeping. */
  resume: (url: string, positionSec: number) => void;
  /** Every attempt is spent; show the user an error. */
  onGiveUp: () => void;
  /** The element refused its source. True when a different one was loaded instead. */
  sourceFailed?: () => boolean;
}

/** Backoff between attempts. Its length is also the attempt budget. */
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];
/** A `stalled` that never turns back into a `timeupdate` within this is a death. */
const STALL_GRACE_MS = 8000;
/** Foregrounding after this long without progress is treated as a stall. */
const STALE_PROGRESS_MS = 30000;

let hooks: RecoveryHooks | null = null;
/** Whether the episode is meant to be playing, which the element's `paused` does not say. */
let wantsPlayback = false;
let attempt = 0;
let stallTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
/** Counts sources, so a lookup that outlives its episode can tell. */
let generation = 0;
let lastProgressAt = 0;
/** Set while `resume()` reloads the element, so its own events don't re-trigger. */
let recovering = false;
/**
 * Where the listener was when the current repair began. `resume()` ends in
 * `audio.load()`, which puts the element back at 0, so a reload that never gets
 * going leaves nothing to read the place from on the next attempt.
 */
let resumeFrom: number | null = null;
/** A repair was due while the device was offline, and is owed once it is back. */
let waitingForNetwork = false;

function clearTimers(): void {
  if (stallTimer) clearTimeout(stallTimer);
  if (retryTimer) clearTimeout(retryTimer);
  stallTimer = retryTimer = null;
}

/** New source loaded, or playback confirmed healthy — forget the failure history. */
export function resetRecovery(): void {
  generation++;
  clearTimers();
  attempt = 0;
  inFlight = false;
  recovering = false;
  resumeFrom = null;
  waitingForNetwork = false;
  lastProgressAt = Date.now();
}

/**
 * Record what the user asked for. Called from every transport entry point
 * (play/pause button, keyboard, Media Session, queue advance). A pause the
 * network imposed never reaches it; one the system made is told apart by
 * `pausedBySystem`.
 */
export function noteUserIntent(playing: boolean): void {
  wantsPlayback = playing;
  if (!playing) clearTimers();
  // A pause stopped the clock on a reload that is still loading. Without it
  // back, pressing play would wait on that request for good.
  else if (recovering && !inFlight && !stallTimer && !retryTimer) armStallGrace();
}

/** Whether the episode is meant to be playing — not whether the element is paused. */
export function userWantsPlayback(): boolean {
  return wantsPlayback;
}

/**
 * What every play button does. A dead element refuses `play()` without an
 * event, so pressing play on one, or on one the watchdog gave up on, has to load
 * it again. The listener asked, so it gets a full budget. A reload already on its
 * way is left to arrive: a second press must not start it over.
 */
export function requestPlay(): void {
  if (audio.error || attempt >= BACKOFF_MS.length) {
    attempt = 0;
    clearTimers();
    noteUserIntent(true);
    void attemptRecovery(true);
    return;
  }
  noteUserIntent(true);
  pbPlay();
}

function armStallGrace(): void {
  stallTimer = setTimeout(() => void attemptRecovery(), STALL_GRACE_MS);
}

/**
 * Stop trying and say so. The intent goes with it: the listener is told the
 * episode did not play, so it must not start by itself later on.
 */
function giveUp(): void {
  noteUserIntent(false);
  hooks?.onGiveUp();
}

/** `asked`: the listener pressed play, rather than the watchdog noticing. */
async function attemptRecovery(asked = false): Promise<void> {
  if (!hooks || inFlight || !wantsPlayback) return;
  if (attempt >= BACKOFF_MS.length) {
    giveUp();
    return;
  }
  // Offline is not a failure worth spending an attempt on — the `online`
  // listener below retries the moment the radio comes back. A listener who
  // pressed play gets an answer now, and a downloaded copy may be it.
  if (navigator.onLine === false && !asked) {
    waitingForNetwork = true;
    return;
  }

  waitingForNetwork = false;
  inFlight = true;
  clearTimers();
  // A seek made while the reload is pending reads as a position of its own;
  // only the untouched 0 that `load()` leaves behind is replaced.
  const here = audio.currentTime;
  const position = recovering && !(here > 0) && resumeFrom !== null ? resumeFrom : here;
  resumeFrom = position;
  const n = attempt++;
  const mine = generation;
  try {
    const url = await hooks.reresolve();
    if (!wantsPlayback || mine !== generation) {
      // User pressed pause, or started another episode, while we were resolving.
      // A downloaded copy comes back as a fresh blob: URL that only `resume`
      // would have adopted, so nobody else will ever revoke it.
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      return;
    }
    if (navigator.onLine === false && !url?.startsWith('blob:')) {
      if (asked) giveUp();
      else waitingForNetwork = true;
      return;
    }
    if (url) {
      recovering = true;
      hooks.resume(url, position);
      // Give the reload a stall grace of its own; a successful `timeupdate`
      // clears it and resets the attempt counter.
      armStallGrace();
      return;
    }
  } catch {
    /* fall through to the backoff */
  } finally {
    // A newer source owns the flag by now, and may have an attempt of its own.
    if (mine === generation) inFlight = false;
  }
  if (mine !== generation) return;
  retryTimer = setTimeout(() => void attemptRecovery(), BACKOFF_MS[n] ?? 15000);
}

/** A repair is due, or the element has given up on its source. */
function inTrouble(): boolean {
  return waitingForNetwork || !!stallTimer || !!retryTimer || !!audio.error;
}

/**
 * Whether the `pause` just reported was the system's doing: headphones
 * unplugged, a call, another app taking the audio. That one is to be left
 * alone, or the episode plays out loud when the app is opened or a background
 * copy lands. Audio that was sound until then is the sign of it. A `play()` the
 * OS refused, and a reload, leave the element paused without any `pause`.
 */
function pausedBySystem(): boolean {
  return (
    audio.paused &&
    !recovering &&
    !inFlight &&
    !inTrouble() &&
    audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
  );
}

/**
 * Verify that something which is supposed to be playing actually is. Cheap
 * enough to call on every foreground transition — on iOS that is the only
 * moment the page is running again after WebKit suspended it.
 */
export function checkPlaybackHealth(): void {
  if (!hooks || !wantsPlayback || inFlight) return;
  const stale = Date.now() - lastProgressAt > STALE_PROGRESS_MS;
  if (audio.paused || stale) void attemptRecovery();
}

/**
 * Wire the watchdog to the engine. Called once from the playback controller;
 * returns a disposer so a second wiring (only tests do this) can retire the
 * first instead of leaving two listeners driving one set of hooks.
 */
export function initRecovery(h: RecoveryHooks): () => void {
  hooks = h;
  resetRecovery();

  const offEngine = onEngine((e) => {
    switch (e.type) {
      case 'timeupdate':
        // Real progress is the only proof of health, and it retires the
        // failure history: a stream that hiccups hourly should get a full
        // budget each time, not run out over a long listen.
        // Our own reload's `load()` pauses the element and fires a timeupdate
        // as it resets to 0; counting that as health would refill the budget
        // on every failed attempt and the watchdog would never give up.
        if (audio.paused) break;
        lastProgressAt = Date.now();
        recovering = false;
        resumeFrom = null;
        waitingForNetwork = false;
        if (stallTimer) {
          clearTimeout(stallTimer);
          stallTimer = null;
        }
        attempt = 0;
        break;
      case 'pause':
        if (wantsPlayback && pausedBySystem()) noteUserIntent(false);
        break;
      case 'play':
        // The system gives the audio back after a call by playing it itself.
        if (!audio.paused) wantsPlayback = true;
        break;
      case 'stalled':
        if (!wantsPlayback || stallTimer || inFlight) break;
        armStallGrace();
        break;
      case 'error':
        // MEDIA_ERR_DECODE (3) is not a network problem and re-fetching the
        // same bytes will decode the same way, so the listener is told at once;
        // everything else is worth a fresh URL. `recovering` suppresses the
        // error our own reload emits.
        if (hooks?.sourceFailed?.()) break;
        if (e.code === 3) {
          if (wantsPlayback) giveUp();
          break;
        }
        if (recovering) break;
        void attemptRecovery();
        break;
      case 'ended':
        wantsPlayback = false;
        resetRecovery();
        break;
    }
  });

  /**
   * Only for playback that is waiting on the network. Healthy audio, a local
   * copy above all, must not be reloaded because the radio came back, and
   * neither must an episode the system paused (unplugged headphones, a call).
   */
  const onOnline = (): void => {
    if (wantsPlayback && inTrouble()) void attemptRecovery();
  };
  window.addEventListener('online', onOnline);

  return () => {
    offEngine();
    window.removeEventListener('online', onOnline);
    clearTimers();
  };
}

/** Test seam: retire a previous wiring and drop all state between cases. */
export function __resetRecoveryForTests(dispose?: () => void): void {
  dispose?.();
  hooks = null;
  wantsPlayback = false;
  resetRecovery();
}
