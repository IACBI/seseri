/**
 * The show's intro/outro skip, opened from the podcast header.
 *
 * A choice applies the moment it is made, as the speed selects do — there is
 * nothing to confirm, and
 * a Cancel that had to undo two selects would only be a second way to close.
 */

import { h } from './h';
import { t } from '../i18n';
import { dialogShell, type DialogShell } from './dialog-shell';
import { TRIMS, setFeedTrim, trimFor, type FeedTrim } from '../state/feed-trim';

let shell: DialogShell | null = null;
let titleEl: HTMLHeadingElement;
let hintEl: HTMLParagraphElement;
let doneBtn: HTMLButtonElement;
const rows: Record<keyof FeedTrim, { label: HTMLLabelElement; select: HTMLSelectElement }> =
  Object.create(null);
let feedId = '';

function row(part: keyof FeedTrim): HTMLDivElement {
  const id = `trim_${part}`;
  const select = h('select', {
    className: 'seri-select trim-sel',
    id,
    on: { change: () => setFeedTrim(feedId, part, Number(select.value)) },
  });
  const label = h('label', { className: 'trim-label', attrs: { for: id } });
  rows[part] = { label, select };
  return h('div', { className: 'trim-row' }, label, select);
}

function build(): DialogShell {
  titleEl = h('h2', { className: 'confirm-title', id: 'trimTitle' });
  hintEl = h('p', { className: 'confirm-msg trim-hint', id: 'trimHint' });
  const close = (): void => shell?.close();
  doneBtn = h('button', { className: 'btn btn-primary', type: 'button', on: { click: close } });
  return dialogShell(
    {
      className: 'trim-dialog',
      labelledBy: 'trimTitle',
      describedBy: 'trimHint',
      onDismiss: close,
    },
    titleEl,
    row('intro'),
    row('outro'),
    hintEl,
    h('div', { className: 'confirm-actions' }, doneBtn),
  );
}

/** Open the trim settings for one show. The labels are rendered per open, in the current language. */
export function openShowTrim(forFeed: string): void {
  if (!forFeed) return;
  shell ??= build();
  feedId = forFeed;
  titleEl.textContent = t('trim_title');
  hintEl.textContent = t('trim_hint');
  doneBtn.textContent = t('close');
  const current = trimFor(feedId);
  for (const part of ['intro', 'outro'] as const) {
    const { label, select } = rows[part];
    label.textContent = t(part === 'intro' ? 'trim_intro' : 'trim_outro');
    select.replaceChildren(
      ...TRIMS.map((s) =>
        h('option', { value: String(s) }, s === 0 ? t('trim_off') : t('trim_len', s)),
      ),
    );
    select.value = String(current[part]);
  }
  shell.open(rows.intro.select);
}
