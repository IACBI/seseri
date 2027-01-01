/**
 * Home view — compact brand header, a "Devam Et" (continue-listening) rail and
 * a "Aboneliklerim" (subscriptions) grid. Falls back to an inviting empty state.
 * Read-only data comes from src/ui/data/continue-listening.ts.
 */

import type { FeedRequest, Subscription } from '../../feeds/types';
import { registerView, viewEl, type View } from '../views';
import { h, icon, metaLine } from '../h';
import { keepFocus } from '../keep-focus';
import { t, currentLang } from '../../i18n';
import { artTile, ROW_ART_PX, SUB_TILE_PX } from '../art-tile';
import { fmtDate, fmtDur, fmtTime } from '../../lib/format';
import { brandMark } from '../brand-mark';
import { BRAND_MARK } from '../icons';
import { createLangMenu } from '../lang-menu';
import {
  clearInbox,
  dismissInboxItem,
  inbox,
  pendingInbox,
  type InboxItem,
} from '../../feeds/inbox';
import { subscriptions } from '../../storage/subscriptions';
import {
  continueListening,
  requestFromSubscription,
  type ContinueItem,
} from '../data/continue-listening';
import { requestFromFeedId } from '../../feeds/feed-id';
import { TOPIC_KEYS } from '../../feeds/topics';
import type { LangKey } from '../../i18n/types';
import { rememberPreview } from '../feed-preview';

export interface HomeViewDeps {
  openFeed(req: FeedRequest): void;
  /** Open a feed AND load its last-played episode — the continue rail's whole job. */
  resumeFeed(req: FeedRequest): void;
  /** Open a feed and start one particular episode — the new-episodes rail. */
  playEpisode(req: FeedRequest, trackId: string): void;
  /** Re-check the subscriptions now. Resolves when the sweep is done. */
  checkForNew(): Promise<void>;
  /** Go to Search, with one topic's shows open when one is given. */
  openSearch(topic?: LangKey): void;
}

export interface HomeView extends View {
  /** Re-render dynamic content (continue rows / subscriptions). */
  refresh(): void;
}

// Built at module scope from the brand-mark constant, so the innerHTML
// assignment below is plainly static — no runtime data can reach it.
const MARKUP = `
    <div class="view-inner home">
      <header class="home-brand">
        <div class="home-brand-id">
          <span class="home-brand-mark" aria-hidden="true">${BRAND_MARK}</span>
          <div class="home-brand-text">
            <h1 class="home-wordmark" tabindex="-1">Seseri</h1>
            <p class="home-tagline" data-i18n="home_tagline">Ücretsiz, hesapsız podcast çalar</p>
          </div>
        </div>
        <div class="home-lang" id="homeLangSel"></div>
      </header>
      <div class="home-sections"></div>
    </div>`;

export function initHomeView(deps: HomeViewDeps): HomeView {
  const el = viewEl('home');
  el.innerHTML = MARKUP;

  el.querySelector('.home-lang')?.append(createLangMenu({ compact: true }));

  const heading = el.querySelector<HTMLElement>('.home-wordmark')!;
  const sectionsEl = el.querySelector<HTMLElement>('.home-sections')!;
  let renderToken = 0;

  /** Wire pointer + keyboard activation onto a role="button" element. */
  function activate(node: HTMLElement, onOpen: () => void): void {
    node.addEventListener('click', onOpen);
    node.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onOpen();
    });
  }

  /** A heading, so a screen reader can jump between Home's sections. */
  function sectionLabel(key: 'home_continue' | 'favs_title' | 'home_new'): HTMLElement {
    return h('h2', { className: 'search-hint', dataset: { i18n: key } }, t(key));
  }

  /**
   * A first visit used to be two lines of grey text and nothing to press. It
   * now offers the two ways in: a search, and the same topics Search starts
   * with, one tap from a list of shows.
   *
   * It stays while nothing is followed, not only while nothing has been heard:
   * one episode played from a search left Home as a single resume row and no
   * way to find a second show. `fresh` is whether the "nothing yet" line is
   * still true.
   */
  function firstRun(fresh: boolean): HTMLElement {
    const topics = h('div', {
      className: 'topic-row home-topics',
      attrs: { role: 'group', 'aria-label': t('sec_browse') },
    });
    for (const key of TOPIC_KEYS) {
      topics.append(
        h(
          'button',
          { className: 'p-mode topic-chip', type: 'button', on: { click: () => deps.openSearch(key) } },
          t(key),
        ),
      );
    }
    return h(
      'div',
      { className: 'empty-state home-first-run' },
      brandMark(true),
      fresh ? h('h2', { className: 'home-first-title' }, t('home_empty')) : null,
      fresh ? h('p', { className: 'empty-state-hint' }, t('home_empty_hint')) : null,
      h(
        'button',
        {
          className: 'btn btn-primary home-first-cta',
          type: 'button',
          dataset: { act: 'find' }, // what keeps the focus on it when Home is drawn again
          on: { click: () => deps.openSearch() },
        },
        icon('ic-search'),
        h('span', {}, t('home_empty_cta')),
      ),
      h('div', { className: 'search-hint' }, t('sec_browse')),
      topics,
    );
  }

  /**
   * The new-episodes rail.
   *
   * A row opens the show AND starts the episode: the listener tapped a
   * specific thing, not a place to browse. Dismissing is separate and
   * deliberate — the rail is a list of decisions to make, so it needs a way to
   * say "not this one" that is not "play it".
   */
  function newRow(item: InboxItem): HTMLElement {
    const req = requestFromFeedId(item.feedId);
    const meta = metaLine([
      fmtDate(item.releaseDate),
      item.trackTimeMillis ? fmtDur(item.trackTimeMillis) : '',
    ]);

    const dismiss = h(
      'button',
      {
        className: 'icon-btn home-new-x',
        type: 'button',
        title: t('home_new_dismiss'),
        dataset: { act: 'dismiss' },
        attrs: { 'aria-label': t('home_new_dismiss') },
        on: {
          click: () => dismissInboxItem(item.feedId, item.trackId),
        },
      },
      icon('ic-x'),
    );

    // The dismiss button is a sibling, not a child: a control inside a
    // `role="button"` is not reachable for a screen reader.
    const open = h(
      'button',
      {
        className: 'row-open',
        type: 'button',
        dataset: { homeRow: '1', act: 'open' },
        on: { click: () => req && deps.playEpisode(req, item.trackId) },
      },
      artTile('row-art', item.art, ROW_ART_PX),
      h(
        'div',
        { className: 'row-info' },
        h('div', { className: 'row-name', attrs: { dir: 'auto' } }, item.title || '—'),
        h(
          'div',
          { className: 'row-sub row-sub-split' },
          h('span', { className: 'row-sub-name', attrs: { dir: 'auto' } }, item.feedName),
          item.feedName && meta.hasChildNodes() ? h('span', { className: 'row-sub-dot' }, '·') : null,
          meta,
        ),
      ),
    );
    return h(
      'div',
      {
        className: 'row home-row home-new-row',
        dataset: { key: 'new\u0000' + item.feedId + '\u0000' + item.trackId },
      },
      open,
      dismiss,
    );
  }

  /**
   * Manual re-check. The automatic sweep skips a feed checked in the last half
   * hour, which is right for an app that runs it on every open and wrong for a
   * listener who knows an episode just dropped — so this one forces it.
   */
  let checking = false;
  // One element for the life of the view: a render during a sweep would
  // otherwise leave a second button behind that nobody repaints.
  const checkBtn = h('button', {
    className: 'btn btn-quiet home-check',
    type: 'button',
    dataset: { act: 'check' },
    on: {
      click: () => {
        if (checking) return;
        checking = true;
        paintCheck();
        void deps.checkForNew().finally(() => {
          checking = false;
          paintCheck();
        });
      },
    },
  });
  function paintCheck(): void {
    checkBtn.textContent = checking ? t('home_checking') : t('home_check_now');
    // Not `disabled`: that takes the focus away from the button just pressed.
    checkBtn.setAttribute('aria-disabled', String(checking));
  }

  function continueRow(item: ContinueItem, lead: boolean): HTMLElement {
    const row = h(
      'div',
      {
        className: 'row home-row',
        role: 'button',
        tabIndex: 0,
        dataset: { homeRow: '1', act: 'open' },
      },
      artTile('row-art', item.episode.art || item.feed.art, ROW_ART_PX),
      h(
        'div',
        { className: 'row-info' },
        h('div', { className: 'row-name', attrs: { dir: 'auto' } }, item.episode.trackName || '—'),
        h(
          'div',
          { className: 'row-sub', attrs: { dir: 'auto' } },
          item.feed.name || item.feed.artist || '',
        ),
      ),
      h('div', { className: 'row-meta' }, fmtTime(item.positionSec)),
      h('span', { className: 'row-go', attrs: { 'aria-hidden': 'true' } }, icon('ic-play', 'icon-fill')),
    );
    activate(row, () => deps.resumeFeed(item.req));

    const bar = h(
      'div',
      { className: 'home-progress' },
      h('div', { className: 'home-progress-fill', style: `--p:${(item.percent / 100).toFixed(4)}` }),
    );
    return h(
      'div',
      {
        className: 'home-continue-item' + (lead ? ' is-lead' : ''),
        dataset: { key: 'continue\u0000' + item.feed.id },
      },
      row,
      bar,
    );
  }

  function subTile(sub: Subscription): HTMLElement | null {
    const req = requestFromSubscription(sub);
    if (!req) return null;
    const tile = h(
      'div',
      {
        className: 'home-sub',
        role: 'button',
        tabIndex: 0,
        dataset: { homeRow: '1', key: 'sub\u0000' + sub.id, act: 'open' },
        title: sub.name || sub.artist || '',
      },
      artTile('home-sub-art', sub.art, SUB_TILE_PX),
      h(
        'div',
        { className: 'home-sub-name', attrs: { dir: 'auto' } },
        sub.name || sub.artist || '—',
      ),
    );
    activate(tile, () => {
      rememberPreview(sub.id, { name: sub.name, artist: sub.artist, art: sub.art });
      deps.openFeed(req);
    });
    return tile;
  }

  /** Where the keyboard lands on Home: the first row, else the way to a first show. */
  function landing(): HTMLElement {
    return el.querySelector<HTMLElement>('[data-home-row], .home-first-cta') ?? heading;
  }

  async function render(): Promise<void> {
    const token = ++renderToken;
    const subs = subscriptions();
    const items = await continueListening();
    if (token !== renderToken) return; // superseded by a newer render
    keepFocus(
      sectionsEl,
      () => sectionsEl.replaceChildren(...sections(subs, items)),
      landing,
    );
  }

  function sections(subs: readonly Subscription[], items: readonly ContinueItem[]): Node[] {
    const nodes: Node[] = [];

    const fresh = pendingInbox();
    if (fresh.length) {
      const head = h(
        'div',
        { className: 'home-new-head' },
        sectionLabel('home_new'),
        h('button', {
          className: 'btn btn-quiet home-new-clear',
          type: 'button',
          dataset: { act: 'clear' },
          on: { click: () => clearInbox() },
        }, t('home_new_clear')),
      );
      nodes.push(head);
      for (const item of fresh) nodes.push(newRow(item));
    }

    if (items.length) {
      nodes.push(sectionLabel('home_continue'));
      items.forEach((item, i) => nodes.push(continueRow(item, i === 0)));
    }

    if (subs.length) {
      paintCheck();
      nodes.push(
        h(
          'div',
          { className: 'home-new-head' },
          sectionLabel('favs_title'),
          checkBtn,
        ),
      );
      const grid = h('div', { className: 'home-subs' });
      for (const sub of subs) {
        const tile = subTile(sub);
        if (tile) grid.append(tile);
      }
      nodes.push(grid);
    }

    if (!subs.length) nodes.push(firstRun(!items.length));

    return nodes;
  }

  // Rebuild when subscriptions change or the language switches (localizes the
  // dynamically-built section labels / empty-state text). Only while visible:
  // a render reads IndexedDB once per subscription, and `onShow` renders
  // anyway, so a change made elsewhere is picked up on the way back.
  const renderIfShown = (): void => {
    if (!el.hidden) void render();
  };
  subscriptions.subscribe(renderIfShown);
  currentLang.subscribe(renderIfShown);
  // A sweep finishing, or a row being dismissed, changes the rail.
  inbox.subscribe(renderIfShown);

  const view: HomeView = {
    name: 'home',
    el,
    refresh() {
      void render();
    },
    onShow() {
      this.refresh();
    },
    focusTarget: landing,
  };
  registerView(view);
  return view;
}
