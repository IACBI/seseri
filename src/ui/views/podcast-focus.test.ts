// @vitest-environment jsdom
/**
 * Acting on an episode replaces its row, and the keyboard was on that row.
 * Focus fell to <body>, so marking three episodes heard meant tabbing in from
 * the top of the page three times.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadJobs, type DownloadJob } from '../../player/download-jobs';
import { clearPlayed } from '../../storage/played';
import { clearQueue } from '../../state/queue';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { t } from '../../i18n';
import { createPlaybackController, type PlaybackController } from '../playback-controller';
import { renderShell } from '../shell';
import { initPodcastView } from './podcast';

const item = (n: number): string => `<item><title>Ep ${n}</title><guid>f${n}</guid>
  <pubDate>Mon, 0${n} Jan 2024 00:00:00 GMT</pubDate>
  <enclosure url="https://cdn.example.com/f${n}.mp3" type="audio/mpeg"/></item>`;
const XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>Focus</title>
  ${item(1)}${item(2)}${item(3)}</channel></rss>`;

let playback: PlaybackController;

async function waitFor(pred: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
}

const at = (row: number, sel: string): HTMLElement =>
  document.querySelectorAll('.ep-item')[row]?.querySelector(sel) as HTMLElement;

function press(row: number, sel: string): HTMLElement {
  const before = at(row, sel);
  before.focus();
  before.click();
  return before;
}

beforeEach(async () => {
  localStorage.clear();
  clearPlayed();
  clearQueue();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(XML, { status: 200 })));
  Element.prototype.scrollIntoView = () => undefined;
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true });
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  playback = createPlaybackController();
  initPodcastView({ playback, onBack: () => undefined, openNowPlaying: () => undefined });
  playback.openFeed({ kind: 'rss', url: 'https://feeds.example.com/focus' });
  await waitFor(() => document.querySelectorAll('.ep-item').length === 3);
});

afterEach(() => {
  downloadJobs.set(new Map());
  vi.unstubAllGlobals();
});

describe('keyboard focus in the episode list', () => {
  it.each(['.ep-played-btn', '.ep-q-btn'])('stays on %s after it is pressed', (sel) => {
    const before = press(1, sel);
    expect(at(1, sel)).not.toBe(before); // the row really was replaced
    expect(document.activeElement).toBe(at(1, sel));
  });

  it('is let go after a mouse press, so the arrow keys go back to seeking', () => {
    at(1, '.ep-open').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    at(1, '.ep-open').focus();
    playback.toggleQueued(1); // redraws the row, as starting to play does
    expect(document.activeElement).toBe(document.body);

    at(1, '.ep-open').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    at(1, '.ep-open').focus();
    playback.toggleQueued(1);
    expect(document.activeElement).toBe(at(1, '.ep-open'));
  });

  it('moves to the row that took the place of a filtered-out one', () => {
    playback.setFilterMode('unplayed');
    press(0, '.ep-played-btn');
    expect(document.querySelectorAll('.ep-item')).toHaveLength(2);
    expect(document.activeElement).toBe(at(0, '.ep-played-btn'));
  });

  it('goes to the active filter when the list has emptied', () => {
    playback.setFilterMode('unplayed');
    for (let i = 0; i < 3; i++) press(0, '.ep-played-btn');
    expect(document.activeElement).toBe(document.querySelector('[data-mode="unplayed"]'));
  });
});

describe('a running download', () => {
  const run = (received: number, ephemeral = false): void => {
    const id = String(playback.session().filtered[0]?.trackId);
    const job: DownloadJob = {
      id,
      feedId: playback.session().meta?.id ?? '',
      title: 'Ep',
      received,
      total: 100,
      startedAt: 0,
      ephemeral,
    };
    downloadJobs.set(new Map([[id, job]]));
  };

  it('is a cancel button beside a progress bar, and keeps both across steps', () => {
    run(10);
    const btn = at(0, '.ep-dl-btn');
    btn.focus();
    expect(btn.getAttribute('role')).toBeNull();
    expect(btn.getAttribute('aria-label')).toBe(t('dl_cancel'));
    const bar = at(0, '[role="progressbar"]');
    expect(bar.closest('button')).toBeNull();
    expect(bar.getAttribute('aria-valuenow')).toBe('10');

    run(55);
    expect(document.activeElement).toBe(btn);
    expect(at(0, '[role="progressbar"]')).toBe(bar);
    expect(bar.getAttribute('aria-valuenow')).toBe('55');
    expect(btn.textContent).toBe('55%');
  });

  it('shows nothing for a prefetch until the listener asks for the episode', () => {
    run(10, true);
    expect(at(0, '.ep-dl-btn').getAttribute('aria-label')).toBe(t('dl_label'));
    expect(at(0, '[role="progressbar"]')).toBeNull();

    run(20);
    expect(at(0, '.ep-dl-btn').getAttribute('aria-label')).toBe(t('dl_cancel'));
    expect(at(0, '[role="progressbar"]').getAttribute('aria-valuenow')).toBe('20');
  });
});

describe('the queue button', () => {
  it('says what a second press does', () => {
    expect(at(0, '.ep-q-btn').getAttribute('aria-label')).toBe(t('btn_queue'));
    press(0, '.ep-q-btn');
    expect(at(0, '.ep-q-btn').getAttribute('aria-label')).toBe(t('queue_remove'));
  });
});
