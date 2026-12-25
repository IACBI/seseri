// @vitest-environment jsdom
/**
 * Two windows of the app on one origin. Every store writes its whole map, so a
 * window holding an old copy used to erase whatever the other one had added.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** One window: its own copy of every module, over the shared localStorage. */
async function openTab() {
  vi.resetModules();
  const subs = await import('./subscriptions');
  const played = await import('./played');
  const progress = await import('./progress');
  const queue = await import('../state/queue');
  const settings = await import('../state/settings');
  const speed = await import('../state/feed-speed');
  const trim = await import('../state/feed-trim');
  settings.loadSettings();
  progress.loadProgress();
  played.loadPlayed();
  subs.loadSubscriptions();
  queue.loadQueue();
  speed.loadFeedSpeeds();
  trim.loadFeedTrims();
  return { subs, played, progress, queue, settings, speed, trim };
}

/** What the browser does for the other windows: one event per changed key. */
function storageEvents(run: () => void): void {
  const read = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
  const before = read();
  run();
  const after = read();
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] !== after[key]) window.dispatchEvent(new StorageEvent('storage', { key }));
  }
}

const stored = (key: string): unknown => JSON.parse(localStorage.getItem(key) ?? 'null');
const show = (id: string) => ({ id, name: 'Show ' + id, artist: '', art: '' });
const item = (trackId: string) => ({ feedId: 'f', trackId, title: '', feedName: '' });

beforeEach(() => localStorage.clear());

describe('two windows open on the same data', () => {
  it('keep each other’s subscriptions, queue and marks', async () => {
    const a = await openTab();
    const b = await openTab();
    storageEvents(() => {
      a.subs.toggleSubscription(show('1'));
      a.played.markPlayed('a');
      a.queue.enqueue(item('a'));
      a.speed.setFeedSpeed('1', 1.5);
      a.trim.setFeedTrim('1', 'intro', 30);
    });
    b.subs.toggleSubscription(show('2'));
    b.played.markPlayed('b');
    b.queue.enqueue(item('b'));
    b.speed.setFeedSpeed('2', 2);
    b.trim.setFeedTrim('2', 'intro', 30);

    expect((stored('pp_favs') as Array<{ id: string }>).map((s) => s.id)).toEqual(['1', '2']);
    expect(Object.keys(stored('pp_played') as object).sort()).toEqual(['a', 'b']);
    expect((stored('pp_queue') as Array<{ trackId: string }>).map((q) => q.trackId)).toEqual(['a', 'b']);
    expect(stored('pp_feed_speed')).toEqual({ 1: 1.5, 2: 2 });
    expect(Object.keys(stored('pp_feed_trim') as object).sort()).toEqual(['1', '2']);
  });

  it('adopt a position the other one deleted, instead of writing it back', async () => {
    localStorage.setItem('pp_prog', '{"e":900,"keep":5}');
    localStorage.setItem('pp_prog_at', '{"e":100,"keep":100}');
    const a = await openTab();
    const b = await openTab();
    storageEvents(() => a.played.markUnplayed('e'));
    b.progress.saveProgressNow(); // what hiding the window does

    expect(stored('pp_prog')).toEqual({ keep: 5 });
  });

  it('do not lose a position that has not reached storage yet', async () => {
    const a = await openTab();
    const b = await openTab();
    b.progress.setProgress('playing', 60); // written up to five seconds later
    storageEvents(() => {
      a.progress.setProgress('other', 30);
      a.progress.saveProgressNow();
    });
    b.progress.saveProgressNow();

    expect(stored('pp_prog')).toEqual({ playing: 60, other: 30 });
  });

  it('keep each other’s settings, and an idle one writes nothing on the way out', async () => {
    localStorage.setItem('pp_settings', JSON.stringify({ lang: 'en' }));
    const a = await openTab();
    const b = await openTab();
    b.settings.setSetting('skipBack', 30); // still waiting to be written
    storageEvents(() => {
      a.settings.setSetting('theme', 'light');
      a.settings.saveSettings();
    });
    b.settings.saveSettings();
    expect(stored('pp_settings')).toMatchObject({ theme: 'light', skipBack: 30 });

    // `a` never heard about that one; leaving must not put its old copy back.
    a.settings.saveSettings();
    expect(stored('pp_settings')).toMatchObject({ theme: 'light', skipBack: 30 });
  });

  it('forget everything when the other one wipes it', async () => {
    localStorage.setItem('pp_prog', '{"e":900}');
    localStorage.setItem('pp_favs', JSON.stringify([show('1')]));
    await openTab();
    const b = await openTab();
    storageEvents(() => localStorage.clear());
    b.progress.saveProgressNow();
    b.played.markPlayed('x');
    b.subs.toggleSubscription(show('2'));

    expect(stored('pp_prog')).toEqual({});
    expect((stored('pp_favs') as Array<{ id: string }>).map((s) => s.id)).toEqual(['2']);
  });
});
