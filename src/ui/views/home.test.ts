// @vitest-environment jsdom
/**
 * The new-episodes rail on Home.
 *
 * A row starts its episode and can be dismissed. The dismiss button used to sit
 * inside a `role="button"` row: its Enter started the episode, and a screen
 * reader could not reach it at all, because a button's content is one label. They
 * are two sibling buttons now.
 */
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { FeedRequest } from '../../feeds/types';
import { inbox, type InboxItem } from '../../feeds/inbox';
import { subscriptions } from '../../storage/subscriptions';
import { renderShell } from '../shell';
import { initHomeView, type HomeView } from './home';

const ITEM: InboxItem = {
  feedId: 'rss:https://feeds.example.com/new',
  trackId: 'n1',
  title: 'Fresh',
  feedName: 'Show',
  releaseDate: '',
  trackTimeMillis: 0,
  art: '',
  foundAt: 1,
};

let playEpisode: Mock<(req: FeedRequest, trackId: string) => void>;
let checkForNew: () => Promise<void>;
let view: HomeView;

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(async () => {
  localStorage.clear();
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  playEpisode = vi.fn<(req: FeedRequest, trackId: string) => void>();
  checkForNew = async () => undefined;
  subscriptions.set([]);
  inbox.set([ITEM, { ...ITEM, trackId: 'n2', title: 'Second' }]);
  view = initHomeView({
    openFeed: () => undefined,
    resumeFeed: () => undefined,
    playEpisode,
    checkForNew: () => checkForNew(),
    openSearch: () => undefined,
  });
  view.refresh();
  await settle();
});

const q = (sel: string): HTMLElement => document.querySelector<HTMLElement>(sel) as HTMLElement;

describe('a new-episode row', () => {
  it('starts the episode from its own button', () => {
    q('.home-new-row .row-open').click();
    expect(playEpisode).toHaveBeenCalledTimes(1);
  });

  it('keeps the dismiss button outside anything that is itself a button', () => {
    const dismiss = q('.home-new-x');
    expect(dismiss.parentElement?.closest('button, [role="button"]')).toBeNull();
    dismiss.click();
    expect(playEpisode).not.toHaveBeenCalled();
  });
});

describe('keyboard focus on Home', () => {
  it('moves to the next row when one is dismissed, and to the search button after the last', async () => {
    const dismiss = async (): Promise<void> => {
      q('.home-new-x').focus();
      q('.home-new-x').click();
      await settle();
    };
    view.el.hidden = false;
    await dismiss();
    expect(document.querySelectorAll('.home-new-row')).toHaveLength(1);
    expect(document.activeElement).toBe(q('.home-new-x'));
    await dismiss();
    expect(document.activeElement).toBe(q('.home-first-cta'));
  });

  it('stays on the search button when an empty Home is drawn again', async () => {
    inbox.set([]);
    view.el.hidden = false;
    await settle();
    q('.home-first-cta').focus();
    const stale = document.activeElement;
    view.refresh();
    await settle();
    expect(stale?.isConnected).toBe(false);
    expect(document.activeElement).toBe(q('.home-first-cta'));
  });

  it('survives the render that follows coming back to the view', async () => {
    view.focusTarget?.()?.focus(); // what showView does, before the rows are rebuilt
    const stale = document.activeElement;
    view.refresh();
    await settle();
    expect(stale?.isConnected).toBe(false);
    expect(document.activeElement).toBe(q('.home-new-row .row-open'));
  });

  it('stays on "check for new" while the check runs and after it', async () => {
    subscriptions.set([{ id: '1', name: 'Show', artist: '', art: '' }]);
    view.refresh();
    await settle();
    let done = (): void => undefined;
    checkForNew = () => new Promise((resolve) => (done = resolve));

    const btn = q('.home-check') as HTMLButtonElement;
    btn.focus();
    btn.click();
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    view.refresh(); // the sweep found something
    await settle();
    done();
    await settle();
    expect(document.activeElement).toBe(q('.home-check'));
    expect(q('.home-check').getAttribute('aria-disabled')).toBe('false');
  });
});
