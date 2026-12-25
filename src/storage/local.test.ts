// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe('after a wipe', () => {
  it('nothing still in memory can write itself back before the reload', async () => {
    const { setProgress, saveProgressNow } = await import('./progress');
    const { setSetting, saveSettings } = await import('../state/settings');
    const { setLastPlayed } = await import('./progress');
    const { hardReset } = await import('./reset');
    setProgress('e1', 1234);
    setSetting('theme', 'light');
    saveProgressNow();
    saveSettings();
    expect(localStorage.length).toBeGreaterThan(0);

    await hardReset();
    // What `beforeunload` and `pagehide` run, and a tick that arrives late.
    setProgress('e1', 1240);
    setLastPlayed('f1', 'e1');
    saveSettings();
    saveProgressNow();

    expect(Object.keys(localStorage)).toEqual([]);
  });
});
