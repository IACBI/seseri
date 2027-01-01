/**
 * Library view — two tabs: subscriptions / downloads.
 * Subscriptions come from the storage/subscriptions signal (live); downloads
 * from storage/db (async, refreshed on every onShow). Removing a download also
 * evicts its cached audio via player/offline.removeCopy.
 */

import type { FeedRequest, Subscription } from '../../feeds/types';
import type { DownloadRecord } from '../../storage/db';
import { artTile, ROW_ART_PX } from '../art-tile';
import { fmtBytes, fmtDate } from '../../lib/format';
import { currentLang, t } from '../../i18n';
import { removeSubscription, subscriptions } from '../../storage/subscriptions';
import { listDownloads } from '../../storage/db';
import { episodeIdOf, removeCopy, storageInfo, type StorageInfo } from '../../player/offline';
import { requestFromSubscription } from '../data/continue-listening';
import { requestFromFeedId } from '../../feeds/feed-id';
import { queue } from '../../state/queue';
import { rememberPreview } from '../feed-preview';
import { confirmDialog } from '../confirm';
import { toast } from '../toast';
import { h, icon, metaLine } from '../h';
import { keepFocus } from '../keep-focus';
import { stateBox } from '../states';
import { registerView, viewEl, type View } from '../views';

export interface LibraryViewDeps {
  openFeed(req: FeedRequest): void;
  /** Open a show and play one of its episodes, downloaded copy first. */
  playEpisode(req: FeedRequest, trackId: string): void;
  openQueue(): void;
  openSearch(): void;
}

type TabName = 'subs' | 'downloads';

/** Remembered across shows for the session (module lives as long as the app). */
let activeTab: TabName = 'subs';

export function initLibraryView(deps: LibraryViewDeps): View {
  const el = viewEl('library');
  el.innerHTML = `
    <div class="view-inner">
      <div class="lib-head">
        <h1 class="view-title" data-i18n="nav_library">Kütüphane</h1>
        <button type="button" class="btn btn-quiet lib-queue" id="libQueue"><svg class="icon" aria-hidden="true"><use href="#ic-list"/></svg><span data-i18n="queue_title">Çalma kuyruğu</span><span class="lib-queue-count" id="libQueueCount" hidden></span></button>
      </div>
      <div class="tabs" role="tablist" data-i18n-aria="nav_library">
        <button type="button" class="tab" role="tab" id="lib-tab-subs"
          aria-controls="lib-panel-subs" data-i18n="lib_tab_subs">Abonelikler</button>
        <button type="button" class="tab" role="tab" id="lib-tab-downloads"
          aria-controls="lib-panel-downloads" data-i18n="lib_tab_downloads">İndirilenler</button>
      </div>
      <div class="lib-panel" role="tabpanel" id="lib-panel-subs" aria-labelledby="lib-tab-subs"></div>
      <div class="lib-panel" role="tabpanel" id="lib-panel-downloads" aria-labelledby="lib-tab-downloads" hidden></div>
    </div>`;

  const subsTab = el.querySelector<HTMLButtonElement>('#lib-tab-subs')!;
  const dlTab = el.querySelector<HTMLButtonElement>('#lib-tab-downloads')!;
  const subsPanel = el.querySelector<HTMLDivElement>('#lib-panel-subs')!;
  const dlPanel = el.querySelector<HTMLDivElement>('#lib-panel-downloads')!;
  const tabs = [subsTab, dlTab];

  // The dock and the player both need something playing; this one does not.
  const queueCount = el.querySelector<HTMLElement>('#libQueueCount')!;
  el.querySelector('#libQueue')!.addEventListener('click', () => deps.openQueue());
  const paintQueueCount = (): void => {
    const n = queue().length;
    queueCount.textContent = String(n);
    queueCount.hidden = n === 0;
  };
  queue.subscribe(paintQueueCount);
  paintQueueCount();

  // ── tab state ────────────────────────────────────────────────────
  function selectTab(name: TabName, focus = false): void {
    activeTab = name;
    for (const [tabEl, tabName] of [
      [subsTab, 'subs'],
      [dlTab, 'downloads'],
    ] as const) {
      const on = tabName === name;
      tabEl.setAttribute('aria-selected', String(on));
      tabEl.tabIndex = on ? 0 : -1;
    }
    subsPanel.hidden = name !== 'subs';
    dlPanel.hidden = name !== 'downloads';
    if (focus) (name === 'subs' ? subsTab : dlTab).focus();
  }

  function onTabKey(e: KeyboardEvent, idx: number): void {
    // Alt/Cmd+arrow is Back/Forward and Ctrl/Cmd+Home/End scroll the page.
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const rtl = document.documentElement.getAttribute('dir') === 'rtl';
    let next: number;
    if (e.key === 'ArrowRight') next = rtl ? idx - 1 : idx + 1;
    else if (e.key === 'ArrowLeft') next = rtl ? idx + 1 : idx - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    next = (next + tabs.length) % tabs.length;
    selectTab(next === 0 ? 'subs' : 'downloads', true);
  }

  subsTab.addEventListener('click', () => selectTab('subs'));
  dlTab.addEventListener('click', () => selectTab('downloads'));
  tabs.forEach((tabEl, i) => tabEl.addEventListener('keydown', (e) => onTabKey(e, i)));

  // ── subscriptions tab ────────────────────────────────────────────
  /**
   * The row is a plain container: the art and text are one button that opens
   * the feed, and the star is a sibling button. A button cannot hold another
   * control, so the star cannot sit inside the open target.
   */
  function subRow(f: Subscription) {
    const star = h('button', {
      className: 'icon-btn faved',
      type: 'button',
      title: t('fav_btn'),
      dataset: { act: 'star' },
      attrs: { 'aria-label': t('fav_btn'), 'aria-pressed': 'true' },
      on: {
        click: async () => {
          if (await confirmDialog('confirm_unsubscribe')) removeSubscription(f.id);
          // the subscriptions signal drives the re-render (see subscribe below)
        },
      },
    }, icon('ic-star', 'icon-fill'));

    const open = h(
      'button',
      {
        className: 'row-open',
        type: 'button',
        dataset: { act: 'open' },
        on: {
          click: () => {
            const req = requestFromSubscription(f);
            if (!req) return;
            rememberPreview(f.id, { name: f.name, artist: f.artist, art: f.art });
            deps.openFeed(req);
          },
        },
      },
      artTile('row-art', f.art, ROW_ART_PX),
      h(
        'div',
        { className: 'row-info' },
        h('div', { className: 'row-name', attrs: { dir: 'auto' } }, f.name),
        f.artist ? h('div', { className: 'row-sub', attrs: { dir: 'auto' } }, f.artist) : null,
      ),
    );

    return h('div', { className: 'row lib-sub-row', dataset: { key: f.id } }, open, star);
  }

  function renderSubs(): void {
    keepFocus(subsPanel, paintSubs, () => subsTab);
  }

  function paintSubs(): void {
    // A show from a source the app no longer reads would be a row that cannot open.
    const list = subscriptions().filter((f) => requestFromSubscription(f));
    subsPanel.replaceChildren();
    if (list.length === 0) {
      subsPanel.append(
        stateBox('empty', t('lib_empty_subs'), {
          hint: t('lib_empty_subs_hint'),
          action: { label: t('home_empty_cta'), icon: 'ic-search', onPress: () => deps.openSearch() },
        }),
      );
      return;
    }
    for (const f of list) subsPanel.append(subRow(f));
  }

  // ── downloads tab ────────────────────────────────────────────────
  let dlRecords: DownloadRecord[] = [];
  let dlStorage: StorageInfo | null = null;

  function dlRow(rec: DownloadRecord, i: number) {
    const trash = h('button', {
      className: 'icon-btn',
      type: 'button',
      title: t('lib_delete_download'),
      dataset: { act: 'delete' },
      attrs: { 'aria-label': t('lib_delete_download') },
      on: {
        click: async () => {
          if (!(await confirmDialog('confirm_delete_download'))) return;
          await removeCopy(rec);
          await refreshDownloads();
          toast(t('dl_removed'));
        },
      },
    }, icon('ic-trash'));

    const req = requestFromFeedId(rec.feedId);
    const body = [
      h('div', { className: 'row-art lib-dl-icon' }, icon(req ? 'ic-play' : 'ic-download')),
      h(
        'div',
        { className: 'row-info' },
        h('div', { className: 'row-name', attrs: { dir: 'auto' } }, rec.title),
        h(
          'div',
          { className: 'row-sub', id: 'dlMeta' + i },
          metaLine([fmtBytes(rec.bytes), fmtDate(new Date(rec.addedAt).toISOString())]),
        ),
      ),
    ];
    return h(
      'div',
      { className: 'row lib-dl-row' + (req ? '' : ' is-static'), dataset: { key: rec.id } },
      // Records from before a download remembered its show can only be deleted.
      ...(req
        ? [
            h(
              'button',
              {
                className: 'row-open',
                type: 'button',
                dataset: { act: 'open' },
                attrs: {
                  'aria-label': t('ep_open', rec.title, i + 1, dlRecords.length),
                  'aria-describedby': 'dlMeta' + i,
                },
                on: { click: () => deps.playEpisode(req, episodeIdOf(rec)) },
              },
              ...body,
            ),
          ]
        : body),
      trash,
    );
  }

  function renderDownloads(): void {
    keepFocus(dlPanel, paintDownloads, () => dlTab);
  }

  function paintDownloads(): void {
    dlPanel.replaceChildren();
    if (dlRecords.length === 0) {
      dlPanel.append(stateBox('empty', t('lib_empty_downloads'), { hint: t('lib_empty_downloads_hint') }));
      return;
    }
    const totalBytes = dlRecords.reduce((a, d) => a + d.bytes, 0);
    dlPanel.append(
      h(
        'div',
        { className: 'lib-dl-summary' },
        t('lib_dl_total', dlRecords.length, fmtBytes(totalBytes)),
      ),
    );
    if (dlStorage && dlStorage.quotaBytes > 0) {
      dlPanel.append(
        h(
          'div',
          { className: 'lib-dl-usage' },
          t('storage_usage', fmtBytes(dlStorage.usageBytes), fmtBytes(dlStorage.quotaBytes)),
        ),
      );
    }
    for (const [i, rec] of dlRecords.entries()) dlPanel.append(dlRow(rec, i));
  }

  async function refreshDownloads(): Promise<void> {
    const [recs, info] = await Promise.all([listDownloads(), storageInfo()]);
    // Self-managed playback copies are not the user's downloads and must not
    // appear here — they would look like files they never asked for.
    dlRecords = recs.filter((r) => !r.ephemeral).sort((a, b) => b.addedAt - a.addedAt);
    dlStorage = info;
    renderDownloads();
  }

  // ── live updates ─────────────────────────────────────────────────
  subscriptions.subscribe(() => renderSubs());
  currentLang.subscribe(() => {
    renderSubs();
    renderDownloads();
  });

  selectTab(activeTab);
  renderSubs();

  const view: View = {
    name: 'library',
    el,
    focusTarget: () => (activeTab === 'subs' ? subsTab : dlTab),
    onShow() {
      selectTab(activeTab);
      renderSubs();
      void refreshDownloads();
    },
  };
  registerView(view);
  return view;
}
