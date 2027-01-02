/**
 * Styled confirmation dialog — replaces native confirm() so destructive
 * actions share one look, translate in place and stay keyboard-friendly.
 * Cancel is the default-focused button so Enter never destroys anything by
 * accident.
 */

import { h } from './h';
import { t } from '../i18n';
import type { LangKey } from '../i18n/types';
import { dialogShell, type DialogShell } from './dialog-shell';

let shell: DialogShell | null = null;
let msgEl: HTMLParagraphElement;
let titleEl: HTMLHeadingElement;
let okBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;
let resolveOpen: ((ok: boolean) => void) | null = null;

/**
 * The answer is given only once the dialog is gone. The browser hands focus back
 * to the opener on `close()`, so by the time the caller acts on "yes" — usually
 * by removing that very row — the list can see where the keyboard was.
 */
function settle(ok: boolean): void {
  const resolve = resolveOpen;
  if (!resolve) return;
  resolveOpen = null;
  shell?.close(() => resolve(ok));
}

function build(): DialogShell {
  okBtn = h('button', {
    className: 'btn btn-danger confirm-ok',
    type: 'button',
    on: { click: () => settle(true) },
  });
  cancelBtn = h('button', {
    className: 'btn confirm-cancel',
    type: 'button',
    on: { click: () => settle(false) },
  });
  titleEl = h('h2', { className: 'confirm-title', id: 'confirmTitle' });
  msgEl = h('p', { className: 'confirm-msg', id: 'confirmMsg' });
  return dialogShell(
    { labelledBy: 'confirmTitle', describedBy: 'confirmMsg', onDismiss: () => settle(false) },
    titleEl,
    msgEl,
    h('div', { className: 'confirm-actions' }, cancelBtn, okBtn),
  );
}

/** Ask the user to confirm a destructive action. Resolves false on Esc/backdrop. */
export function confirmDialog(messageKey: LangKey): Promise<boolean> {
  shell ??= build();
  settle(false); // never two questions at once
  titleEl.textContent = t('confirm_title');
  msgEl.textContent = t(messageKey);
  okBtn.textContent = t('confirm_ok');
  cancelBtn.textContent = t('confirm_cancel');
  shell.open(cancelBtn);
  return new Promise((resolve) => {
    resolveOpen = resolve;
  });
}
