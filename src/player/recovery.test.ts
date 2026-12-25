// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audio } from './engine';
import {
  __resetRecoveryForTests,
  checkPlaybackHealth,
  initRecovery,
  noteUserIntent,
  requestPlay,
  resetRecovery,
  userWantsPlayback,
} from './recovery';

/**
 * The watchdog is a module singleton wired to the one `<audio>` element, so
 * every case re-arms it rather than constructing a new one, retiring the
 * previous wiring first.
 */
let dispose: (() => void) | undefined;

function arm(reresolve: () => Promise<string | null>) {
  const resume = vi.fn();
  const onGiveUp = vi.fn();
  dispose = initRecovery({ reresolve, resume, onGiveUp });
  return { resume, onGiveUp };
}

const fire = (type: string): void => {
  audio.dispatchEvent(new Event(type));
};

describe('playback recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetRecoveryForTests(dispose);
    dispose = undefined;
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('re-resolves and resumes at the same position after a stall', async () => {
    const { resume } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    audio.currentTime = 0; // jsdom keeps whatever we set
    fire('stalled');

    expect(resume).not.toHaveBeenCalled(); // still inside the grace window
    await vi.advanceTimersByTimeAsync(8000);
    expect(resume).toHaveBeenCalledWith('https://x/fresh.m4a', 0);
  });

  it('leaves a pause the user asked for alone', async () => {
    const { resume, onGiveUp } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    noteUserIntent(false);
    fire('stalled');
    fire('error');

    await vi.advanceTimersByTimeAsync(60000);
    expect(resume).not.toHaveBeenCalled();
    expect(onGiveUp).not.toHaveBeenCalled();
  });

  it('reports a decode error at once instead of retrying it', async () => {
    const { resume, onGiveUp } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    // The engine reads `audio.error`; jsdom never populates it, so the constant
    // is set directly. 3 is MEDIA_ERR_DECODE — refetching decodes the same way.
    Object.defineProperty(audio, 'error', { value: { code: 3 }, configurable: true });
    fire('error');
    await vi.advanceTimersByTimeAsync(60000);
    expect(resume).not.toHaveBeenCalled();
    expect(onGiveUp).toHaveBeenCalledTimes(1);
    Object.defineProperty(audio, 'error', { value: null, configurable: true });
  });

  it('keeps retrying a resume that never produces progress, then gives up', async () => {
    const { resume, onGiveUp } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    fire('error');
    await vi.advanceTimersByTimeAsync(120000);
    // One per attempt in the budget: a reload that stalls again is still a
    // failure, and the stall grace paces the next try.
    expect(resume).toHaveBeenCalledTimes(5);
    expect(onGiveUp).toHaveBeenCalled();
  });

  it('keeps the place when the reload it started never gets going', async () => {
    const { resume } = arm(async () => 'https://x/fresh.m4a');
    // A real `resume` ends in `audio.load()`, which puts the element back at 0.
    resume.mockImplementation(() => {
      audio.currentTime = 0;
    });
    noteUserIntent(true);
    audio.currentTime = 600;
    fire('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenNthCalledWith(1, 'https://x/fresh.m4a', 600);

    // No `loadedmetadata`, no progress: the stall grace expires and tries again.
    await vi.advanceTimersByTimeAsync(8000);
    expect(resume).toHaveBeenNthCalledWith(2, 'https://x/fresh.m4a', 600);
  });

  it('gives up after the attempt budget and stops trying', async () => {
    const { resume, onGiveUp } = arm(async () => null); // never resolvable
    noteUserIntent(true);
    fire('error');

    // 5 attempts, each behind its own backoff step.
    await vi.advanceTimersByTimeAsync(60000);
    expect(resume).not.toHaveBeenCalled();
    expect(onGiveUp).toHaveBeenCalled();
  });

  it('forgets the intent it gave up on, so nothing starts by itself later', async () => {
    const { resume, onGiveUp } = arm(async () => null);
    noteUserIntent(true);
    fire('error');
    await vi.advanceTimersByTimeAsync(60000);
    expect(onGiveUp).toHaveBeenCalledTimes(1);
    expect(userWantsPlayback()).toBe(false);

    checkPlaybackHealth();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60000);
    expect(resume).not.toHaveBeenCalled();
    expect(onGiveUp).toHaveBeenCalledTimes(1);
  });

  describe('pressing play on a dead element', () => {
    const fail = (code: number | null): void => {
      const value = code === null ? null : { code };
      Object.defineProperty(audio, 'error', { value, configurable: true });
    };
    afterEach(() => fail(null));

    it('loads it again, from where it stopped, with a full budget', async () => {
      const { resume, onGiveUp } = arm(async () => 'https://x/fresh.m4a');
      resume.mockImplementation(() => {
        audio.currentTime = 0;
      });
      noteUserIntent(true);
      audio.currentTime = 600;
      fail(4);
      fire('error');
      await vi.advanceTimersByTimeAsync(120000);
      expect(onGiveUp).toHaveBeenCalledTimes(1);
      resume.mockClear();

      requestPlay();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledWith('https://x/fresh.m4a', 600);

      await vi.advanceTimersByTimeAsync(120000);
      expect(resume).toHaveBeenCalledTimes(5);
      expect(onGiveUp).toHaveBeenCalledTimes(2);
    });

    it('does not start over a reload that is still loading', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      resume.mockImplementation(() => fail(null)); // `load()` clears the error
      fail(4);
      requestPlay();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledTimes(1);

      requestPlay();
      noteUserIntent(false);
      requestPlay();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledTimes(1);

      // One that hangs is still tried again, even after a pause.
      await vi.advanceTimersByTimeAsync(8000);
      expect(resume).toHaveBeenCalledTimes(2);
    });

    it('answers straight away when offline, and still plays a local copy', async () => {
      let answer = 'https://x/fresh.m4a';
      const { resume, onGiveUp } = arm(async () => answer);
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      fail(4);
      requestPlay();
      await vi.advanceTimersByTimeAsync(0);
      expect(onGiveUp).toHaveBeenCalledTimes(1);
      expect(resume).not.toHaveBeenCalled();

      answer = 'blob:local';
      requestPlay();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledWith('blob:local', expect.any(Number));
    });
  });

  it('does not spend an attempt while the device is offline', async () => {
    const reresolve = vi.fn(async () => 'https://x/fresh.m4a');
    arm(reresolve);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    noteUserIntent(true);
    fire('error');
    await vi.advanceTimersByTimeAsync(30000);
    expect(reresolve).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(reresolve).toHaveBeenCalled();
  });

  it('leaves playback alone when the network returns and nothing was waiting for it', async () => {
    const reresolve = vi.fn(async () => 'https://x/fresh.m4a');
    arm(reresolve);
    noteUserIntent(true); // playing, or paused by the system: either way, not a fault
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60000);
    expect(reresolve).not.toHaveBeenCalled();
  });

  it('does not wait out the stall grace once the network returns', async () => {
    const { resume } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    fire('stalled');
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('treats a foregrounded but stalled element as needing repair', async () => {
    const { resume } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(true);
    resetRecovery(); // marks progress as of now
    checkPlaybackHealth(); // paused in jsdom -> repair
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenCalled();
  });

  describe('coming back to an episode the system paused', () => {
    const element = (paused: boolean, readyState: number): void => {
      Object.defineProperty(audio, 'paused', { value: paused, configurable: true });
      Object.defineProperty(audio, 'readyState', { value: readyState, configurable: true });
    };
    afterEach(() => {
      Reflect.deleteProperty(audio, 'paused');
      Reflect.deleteProperty(audio, 'readyState');
    });

    it('leaves it paused, however long ago that was', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      noteUserIntent(true);
      element(true, HTMLMediaElement.HAVE_ENOUGH_DATA); // headphones unplugged, a call
      fire('pause');
      expect(userWantsPlayback()).toBe(false); // what a background copy landing asks

      fire('stalled'); // buffering ahead can still run dry
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      checkPlaybackHealth();
      await vi.advanceTimersByTimeAsync(60000);
      expect(resume).not.toHaveBeenCalled();
    });

    it('watches it again once the system plays it again', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      noteUserIntent(true);
      element(true, HTMLMediaElement.HAVE_ENOUGH_DATA);
      fire('pause');
      element(false, HTMLMediaElement.HAVE_ENOUGH_DATA); // the call is over
      fire('play');
      fire('stalled');
      await vi.advanceTimersByTimeAsync(8000);
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it('still starts one the OS refused to play in the background', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      noteUserIntent(true);
      element(true, HTMLMediaElement.HAVE_ENOUGH_DATA); // loaded, and never played
      checkPlaybackHealth();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it('still repairs one that ran out of data', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      noteUserIntent(true);
      element(true, HTMLMediaElement.HAVE_CURRENT_DATA);
      fire('pause');
      checkPlaybackHealth();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it('still repairs one that claims to play and gets nowhere', async () => {
      const { resume } = arm(async () => 'https://x/fresh.m4a');
      noteUserIntent(true);
      element(false, HTMLMediaElement.HAVE_ENOUGH_DATA);
      checkPlaybackHealth();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).not.toHaveBeenCalled(); // progress was a moment ago

      await vi.advanceTimersByTimeAsync(31000);
      checkPlaybackHealth();
      await vi.advanceTimersByTimeAsync(0);
      expect(resume).toHaveBeenCalledTimes(1);
    });
  });

  it('stays quiet when nothing is meant to be playing', async () => {
    const { resume } = arm(async () => 'https://x/fresh.m4a');
    noteUserIntent(false);
    checkPlaybackHealth();
    await vi.advanceTimersByTimeAsync(30000);
    expect(resume).not.toHaveBeenCalled();
  });

  it('revokes the blob it was handed when the user paused during the lookup', async () => {
    const revoke = vi.fn();
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      let settle!: (url: string) => void;
      const lookup = new Promise<string>((resolve) => {
        settle = resolve;
      });
      const { resume } = arm(() => lookup);
      noteUserIntent(true);
      fire('error'); // starts a recovery, which parks on the lookup
      await vi.advanceTimersByTimeAsync(0);

      noteUserIntent(false); // pause while the download's blob is being minted
      settle('blob:minted-while-pausing');
      await vi.advanceTimersByTimeAsync(0);

      expect(resume).not.toHaveBeenCalled();
      expect(revoke).toHaveBeenCalledWith('blob:minted-while-pausing');
    } finally {
      URL.revokeObjectURL = original;
    }
  });

  it('drops a lookup that finishes after another episode was started', async () => {
    let settle!: (url: string) => void;
    const { resume } = arm(() => new Promise<string>((resolve) => (settle = resolve)));
    noteUserIntent(true);
    fire('error');
    await vi.advanceTimersByTimeAsync(0);

    resetRecovery(); // what loading the next episode does
    settle('https://x/previous.mp3');
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).not.toHaveBeenCalled();

    // The new episode still gets a watchdog of its own.
    fire('error');
    await vi.advanceTimersByTimeAsync(0);
    settle('https://x/next.mp3');
    await vi.advanceTimersByTimeAsync(0);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith('https://x/next.mp3', 0);
  });

  it('leaves a network URL alone when the user paused during the lookup', async () => {
    const revoke = vi.fn();
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      let settle!: (url: string) => void;
      const lookup = new Promise<string>((resolve) => {
        settle = resolve;
      });
      arm(() => lookup);
      noteUserIntent(true);
      fire('error');
      await vi.advanceTimersByTimeAsync(0);
      noteUserIntent(false);
      settle('https://x/fresh.m4a');
      await vi.advanceTimersByTimeAsync(0);
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      URL.revokeObjectURL = original;
    }
  });
});
