// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initMarquee, type Marquee } from './marquee';

/**
 * jsdom has no layout, no Web Animations and no ResizeObserver, so overflow is
 * declared rather than measured and `animate` is recorded. What is under test
 * is the decision — does this text move at all, which way, and for how long —
 * not the browser's compositing.
 */

let overflowPx = 0;
let reduceMotion = false;
let animate: ReturnType<typeof vi.fn>;
let hidden = false;
/** Ended after each test: every marquee listens to the one document. */
let live: Marquee[] = [];

/** Enough of an Animation to follow: it keeps time unless paused or cancelled. */
class FakeAnimation {
  onfinish: (() => void) | null = null;
  private from: number | null = Date.now();
  private at = 0;
  get running(): boolean {
    return this.from !== null;
  }
  get currentTime(): number {
    return this.at + (this.from === null ? 0 : Date.now() - this.from);
  }
  set currentTime(ms: number) {
    this.at = ms;
    this.from = Date.now();
  }
  pause(): void {
    this.at = this.currentTime;
    this.from = null;
  }
  cancel(): void {
    this.at = 0;
    this.from = null;
  }
}
const drifts = (): FakeAnimation[] => animate.mock.results.map((r) => r.value as FakeAnimation);
const running = (): number => drifts().filter((a) => a.running).length;

/** Which edges are faded: the start of the text, its end, or both. */
function edges(el: HTMLElement): string {
  const on = (name: string): boolean => parseFloat(el.style.getPropertyValue(name) || '0') > 0;
  return [on('--fade-s') ? 'start' : '', on('--fade-e') ? 'end' : ''].filter(Boolean).join('+');
}

function setHidden(value: boolean): void {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
}

function host(direction: 'ltr' | 'rtl' = 'ltr'): HTMLElement {
  const el = document.createElement('div');
  el.style.direction = direction;
  Object.defineProperty(el, 'clientWidth', { get: () => 100 });
  Object.defineProperty(el, 'scrollWidth', { get: () => 100 + overflowPx });
  document.body.appendChild(el);
  return el;
}

function marquee(el: HTMLElement): Marquee {
  const m = initMarquee(el);
  live.push(m);
  return m;
}

/** initMarquee measures inside a rAF; run every pending frame. */
function flushFrames(): void {
  vi.advanceTimersByTime(32);
}

beforeEach(() => {
  vi.useFakeTimers();
  overflowPx = 0;
  reduceMotion = false;
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  animate = vi.fn(() => new FakeAnimation());
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    writable: true,
    value: animate,
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    get matches() {
      return reduceMotion;
    },
    addEventListener() {},
    removeEventListener() {},
  }));
});

afterEach(() => {
  for (const m of live) m.destroy();
  live = [];
  Reflect.deleteProperty(document, 'hidden');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('initMarquee', () => {
  it('leaves text that fits alone', () => {
    const el = host();
    marquee(el).set('short');
    flushFrames();
    expect(animate).not.toHaveBeenCalled();
    expect(el.className).toBe('marquee');
  });

  it('drifts text that overflows, and keeps the full string on hover', () => {
    overflowPx = 260;
    const el = host();
    marquee(el).set('a title far longer than its box');
    flushFrames();

    expect(el.classList.contains('marquee-on')).toBe(true);
    expect(el.title).toBe('a title far longer than its box');
    const [frames, timing] = animate.mock.calls[0] as [Keyframe[], KeyframeAnimationOptions];
    expect(frames.at(-1)?.transform).toBe('none');
    expect(frames[2]?.transform).toBe('translateX(-260px)');
    // 260px at 26px/s is 10s each way, plus a 1.8s rest at both ends.
    expect(timing.duration).toBe(2 * 10_000 + 2 * 1800);
    expect(timing.iterations).toBe(1);
  });

  it('rests on the ellipsis after one pass, and plays again when pointed at', () => {
    overflowPx = 260;
    const el = host();
    marquee(el).set('a title far longer than its box');
    flushFrames();
    drifts()[0]?.onfinish?.();
    expect(el.className).toBe('marquee');
    expect(edges(el)).toBe('');
    vi.advanceTimersByTime(60_000);
    expect(animate).toHaveBeenCalledTimes(1);

    el.dispatchEvent(new Event('pointerenter'));
    flushFrames();
    expect(animate).toHaveBeenCalledTimes(2);
    // Pointing at a drift that is under way does not start it over.
    el.dispatchEvent(new Event('pointerenter'));
    flushFrames();
    expect(animate).toHaveBeenCalledTimes(2);
  });

  it('drifts the other way when the text runs right-to-left', () => {
    overflowPx = 260;
    marquee(host('rtl')).set('عنوان طويل جدا');
    flushFrames();
    const [frames] = animate.mock.calls[0] as [Keyframe[]];
    expect(frames[2]?.transform).toBe('translateX(260px)');
  });

  it('falls back to the ellipsis when motion is reduced', () => {
    overflowPx = 260;
    reduceMotion = true;
    const el = host();
    marquee(el).set('a title far longer than its box');
    flushFrames();
    expect(animate).not.toHaveBeenCalled();
    expect(el.classList.contains('marquee-on')).toBe(false);
  });
});

/** 260px of overflow: rest 1.8s, drift 10s, rest 1.8s, drift back 10s. */
describe('the edge fades', () => {
  function start(): { el: HTMLElement; m: Marquee } {
    overflowPx = 260;
    const el = host();
    const m = marquee(el);
    m.set('a title far longer than its box');
    flushFrames();
    return { el, m };
  }

  it('are not animated for the whole length of the drift', () => {
    start();
    vi.advanceTimersByTime(60_000);
    // Only the transform, which the compositor runs without the main thread.
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames] = animate.mock.calls[0] as [Keyframe[]];
    expect(frames.some((f) => Object.keys(f).some((k) => k.startsWith('--fade')))).toBe(false);
  });

  it('mark the side that is cutting text off, cycle after cycle', () => {
    const { el } = start();
    for (let cycle = 0; cycle < 3; cycle++) {
      expect(edges(el)).toBe('end');
      vi.advanceTimersByTime(5_000);
      expect(edges(el)).toBe('start+end');
      vi.advanceTimersByTime(8_000);
      expect(edges(el)).toBe('start');
      vi.advanceTimersByTime(5_000);
      expect(edges(el)).toBe('start+end');
      vi.advanceTimersByTime(5_600);
    }
  });

  it('follow the drift when their timer comes late', () => {
    const { el } = start();
    // A throttled timer: the drift is at its far end before the first one fires.
    const [drift] = drifts();
    if (drift) drift.currentTime = 12_500;
    vi.advanceTimersByTime(1_800);
    expect(edges(el)).toBe('start+end'); // 14.3 s in, on the way back
    vi.advanceTimersByTime(23_600 - 14_300);
    expect(edges(el)).toBe('end');
  });
});

describe('a marquee nobody can see', () => {
  function start(): { el: HTMLElement; m: Marquee } {
    overflowPx = 260;
    const el = host();
    const m = marquee(el);
    m.set('a title far longer than its box');
    flushFrames();
    expect(running()).toBe(1);
    return { el, m };
  }

  it('does nothing while it is inactive, and starts over when it is shown', () => {
    const { el, m } = start();
    vi.advanceTimersByTime(5_000);
    m.setActive(false);
    expect(running()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    m.set('another title far longer than its box');
    flushFrames();
    expect(running()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    m.setActive(true);
    flushFrames();
    expect(running()).toBe(1);
    expect(edges(el)).toBe('end');
  });

  it('does nothing while the page is hidden, and starts over on return', () => {
    const { el } = start();
    vi.advanceTimersByTime(5_000);
    setHidden(true);
    expect(running()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    setHidden(false);
    flushFrames();
    expect(running()).toBe(1);
    expect(edges(el)).toBe('end');
  });

  it('stays still on return to a page whose marquee is inactive', () => {
    const { m } = start();
    m.setActive(false);
    setHidden(true);
    setHidden(false);
    flushFrames();
    expect(running()).toBe(0);
  });

  it('keeps one drift and one timer when the text changes', () => {
    const { m } = start();
    vi.advanceTimersByTime(5_000);
    m.set('another title far longer than its box');
    flushFrames();
    expect(running()).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    overflowPx = 0;
    m.set('short');
    flushFrames();
    expect(running()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves nothing behind when it is destroyed', async () => {
    let fontsReady = (): void => undefined;
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise<void>((resolve) => (fontsReady = resolve)) },
    });
    const { el, m } = start();
    Reflect.deleteProperty(document, 'fonts');
    vi.advanceTimersByTime(5_000);
    m.destroy();
    fontsReady();
    setHidden(true);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(running()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(el.className).toBe('marquee');
    expect(edges(el)).toBe('');
  });
});
