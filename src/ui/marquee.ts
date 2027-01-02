/**
 * Drifting label for text that is wider than the box it sits in.
 *
 * Episode titles routinely run longer than the mini dock or a phone's width,
 * and an ellipsis eats exactly the part that tells one episode from the next
 * ("… 15. Bölüm" vs "… 16. Bölüm"). The label drifts to its end, waits, and
 * drifts back, so the whole title can be read without opening anything.
 *
 * Once there and back, then it rests on the ellipsis: text that never stops
 * moving is hard to read anything beside. Pointing at it plays it again.
 *
 * It only moves when the text really does overflow; otherwise the element
 * behaves like the plain truncated line it always was, which is also the
 * reduced-motion fallback.
 */

/** Drift speed: slow enough to read a word at a time. */
const SPEED_PX_PER_S = 26;
/** Rest at each end, so both the start and the end are readable standing still. */
const DWELL_MS = 1800;
/** Under a few pixels the ellipsis is cheaper than the motion. */
const MIN_OVERFLOW_PX = 6;
/** Width of the fade on the edge that is cutting text off. */
const FADE_PX = 14;
/** How long a fade takes to come or go: `--d-slow`, which signal-line.css uses. */
const FADE_MS = 300;

export interface Marquee {
  /** Replace the text, then re-measure and restart the drift if it overflows. */
  set(text: string): void;
  /** Whether anyone can see it. While it is not active, nothing runs. */
  setActive(on: boolean): void;
  /** Detach observers — for tests and teardown. */
  destroy(): void;
}

/**
 * Take over `host`'s text content. The caller must write through `set()`
 * afterwards: assigning `host.textContent` directly would remove the track
 * element the animation runs on.
 */
export function initMarquee(host: HTMLElement): Marquee {
  host.classList.add('marquee');
  const track = document.createElement('span');
  track.className = 'marquee-track';
  host.replaceChildren(track);

  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  let anim: Animation | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let active = true;
  let destroyed = false;

  function stop(): void {
    anim?.cancel();
    anim = null;
    clearTimeout(timer);
    host.style.removeProperty('--fade-s');
    host.style.removeProperty('--fade-e');
    // Back to a plain inline run, which is what `text-overflow` needs to
    // draw the ellipsis — and what the measurement below assumes.
    host.classList.remove('marquee-on');
  }

  function measure(): void {
    stop();
    if (reduce?.matches || !active || document.hidden) return;
    const shift = host.scrollWidth - host.clientWidth;
    if (shift < MIN_OVERFLOW_PX) return;

    const travelMs = (shift / SPEED_PX_PER_S) * 1000;
    const total = 2 * travelMs + 2 * DWELL_MS;
    // RTL text overflows towards the start, so the drift reverses with it.
    const sign = getComputedStyle(host).direction === 'rtl' ? 1 : -1;
    const away = `translateX(${sign * shift}px)`;
    host.classList.add('marquee-on');
    const at: [number, number, number, number, number] = [
      0,
      DWELL_MS / total,
      (DWELL_MS + travelMs) / total,
      (2 * DWELL_MS + travelMs) / total,
      1,
    ];
    const drift = track.animate(
      [
        { offset: at[0], transform: 'none', easing: 'ease-in-out' },
        { offset: at[1], transform: 'none', easing: 'ease-in-out' },
        { offset: at[2], transform: away, easing: 'ease-in-out' },
        { offset: at[3], transform: away, easing: 'ease-in-out' },
        { offset: at[4], transform: 'none' },
      ],
      { duration: total, iterations: 1 },
    );
    anim = drift;
    drift.onfinish = stop;

    // The edge that has text running past it fades; the one that does not stays
    // crisp, so a title at rest starts with a whole first letter. A mask cannot
    // be animated off the main thread, so the fades are switched at the few
    // moments they change instead of being tied to every frame of the drift.
    const lead = Math.min(FADE_MS, travelMs);
    const phases = [
      { until: DWELL_MS, start: false, end: true },
      { until: DWELL_MS + travelMs - lead, start: true, end: true },
      { until: 2 * DWELL_MS + travelMs, start: true, end: false },
      { until: total - lead, start: true, end: true },
      { until: total, start: false, end: true },
    ];
    const paintEdges = (): void => {
      // Read off the drift, not counted here: a timer can come late.
      const now = Number(drift.currentTime ?? 0) % total;
      const phase = phases.find((p) => now < p.until);
      if (!phase) return;
      host.style.setProperty('--fade-s', phase.start ? `${FADE_PX}px` : '0px');
      host.style.setProperty('--fade-e', phase.end ? `${FADE_PX}px` : '0px');
      timer = setTimeout(paintEdges, Math.max(16, phase.until - now));
    };
    paintEdges();
  }

  /** Hold still where it is: snapping back would show while the sheet slides out. */
  function freeze(): void {
    anim?.pause();
    clearTimeout(timer);
  }

  /** Coalesce the bursts a resize or a font swap fires. */
  function schedule(): void {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  }

  function onVisibility(): void {
    if (document.hidden) freeze();
    else schedule();
  }

  const replay = (): void => {
    if (!anim) schedule();
  };

  const ro = new ResizeObserver(schedule);
  ro.observe(host);
  reduce?.addEventListener('change', schedule);
  host.addEventListener('pointerenter', replay);
  document.addEventListener('visibilitychange', onVisibility);
  // Webfonts land after first paint and change the text width, not the box's.
  void document.fonts?.ready.then(schedule);

  return {
    set(text: string): void {
      if (track.textContent === text) return;
      track.textContent = text;
      // The full string stays reachable on hover even while it is clipped.
      host.title = text;
      schedule();
    },
    setActive(on: boolean): void {
      if (active === on) return;
      active = on;
      if (on) schedule();
      else freeze();
    },
    destroy(): void {
      destroyed = true;
      stop();
      ro.disconnect();
      reduce?.removeEventListener('change', schedule);
      host.removeEventListener('pointerenter', replay);
      document.removeEventListener('visibilitychange', onVisibility);
      if (frame) cancelAnimationFrame(frame);
    },
  };
}
