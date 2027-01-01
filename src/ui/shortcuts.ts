/**
 * Keyboard shortcut cheatsheet, opened with `?`.
 *
 * The shortcuts themselves already existed (playback-controller wires them) but
 * were undocumented anywhere in the UI, so nobody could discover them.
 */

import { t } from '../i18n';
import type { LangKey } from '../i18n/types';
import { settings } from '../state/settings';
import { dialogShell, type DialogShell } from './dialog-shell';
import { h } from './h';
import { modalOpen } from './modal';

/**
 * Whether a key pressed anywhere in the app is a shortcut: not while typing,
 * not under a dialog, not when something nearer has claimed it, and not for a
 * listener who has switched them off. Speech input types whole words into the
 * page, and every letter of them would otherwise be a command.
 */
export function shortcutsApply(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || !settings().keyShortcuts) return false;
  const target = e.target as HTMLElement;
  if (target.closest?.('input, select, textarea') || target.isContentEditable) return false;
  return !modalOpen();
}

/** [keycap, description key] — keycaps are symbols, so they are not translated. */
const ROWS: ReadonlyArray<readonly [string, LangKey]> = [
  ['Space', 'sc_playpause'],
  ['←', 'sc_back'],
  ['→', 'sc_forward'],
  ['↑', 'sc_prev'],
  ['↓', 'sc_next'],
  ['Home / End', 'sc_seek_edges'],
  // The list has its own meaning for the arrows while it has focus; without a
  // line here the sheet claims they always seek.
  ['↑ ↓ ← →', 'sc_list'],
  ['[', 'sc_sidebar'],
  ['Esc', 'sc_close'],
  ['?', 'sc_help'],
];

let shell: DialogShell | null = null;
let titleEl: HTMLHeadingElement;
let listEl: HTMLElement;
let closeBtn: HTMLButtonElement;

function render(): void {
  titleEl.textContent = t('sc_title');
  closeBtn.textContent = t('close');
  listEl.replaceChildren(
    ...ROWS.map(([cap, key]) =>
      h(
        'div',
        { className: 'sc-row' },
        h('kbd', { className: 'sc-key' }, cap),
        h('span', { className: 'sc-desc' }, t(key)),
      ),
    ),
  );
}

function build(): DialogShell {
  titleEl = h('h2', { className: 'confirm-title', id: 'scTitle' });
  listEl = h('div', { className: 'sc-list' });
  const close = (): void => shell?.close();
  closeBtn = h('button', { className: 'btn', type: 'button', on: { click: close } });
  return dialogShell(
    { className: 'sc-dialog', labelledBy: 'scTitle', onDismiss: close },
    titleEl,
    listEl,
    h('div', { className: 'confirm-actions' }, closeBtn),
  );
}

export function openShortcuts(): void {
  shell ??= build();
  render();
  shell.open(closeBtn);
}

/** Global `?` handler. */
export function initShortcuts(): void {
  document.addEventListener('keydown', (e) => {
    if (e.key !== '?' || !shortcutsApply(e)) return;
    e.preventDefault();
    openShortcuts();
  });
}
