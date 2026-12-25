/**
 * Styled confirmation dialog — replaces native confirm() so destructive
 * actions share one look, translate in place and stay keyboard-friendly.
 * Native <dialog> gives the focus trap, Esc and backdrop for free; Cancel is
 * the default-focused button so Enter never destroys anything by accident.
 */

import { h } from './h';
import { t } from '../i18n';
import type { LangKey } from '../i18n/types';

let dialog: HTMLDialogElement | null = null;
let msgEl: HTMLParagraphElement;
let titleEl: HTMLHeadingElement;
let okBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;
let resolveOpen: ((ok: boolean) => void) | null = null;
/** Ends the closing animation at once; null when nothing is closing. */
let finishClosing: (() => void) | null = null;

/**
 * The answer is given only once the dialog is gone. The browser hands focus back
 * to the opener on `close()`, so by the time the caller acts on "yes" — usually
 * by removing that very row — the list can see where the keyboard was.
 */
function settle(ok: boolean): void {
  if (!dialog?.open || finishClosing) return;
  const resolve = resolveOpen;
  resolveOpen = null;
  dialog.classList.remove('open');
  const finish = (): void => {
    clearTimeout(timer);
    finishClosing = null;
    dialog?.close();
    resolve?.(ok);
  };
  const timer = setTimeout(finish, 180);
  finishClosing = finish;
}

function build(): HTMLDialogElement {
  okBtn = h('button', { className: 's-btn danger confirm-ok', on: { click: () => settle(true) } });
  cancelBtn = h('button', { className: 's-btn confirm-cancel', on: { click: () => settle(false) } });
  titleEl = h('h2', { className: 'confirm-title', id: 'confirmTitle' });
  msgEl = h('p', { className: 'confirm-msg', id: 'confirmMsg' });
  const d = h(
    'dialog',
    { className: 'confirm-dialog', attrs: { 'aria-labelledby': 'confirmTitle', 'aria-describedby': 'confirmMsg' } },
    titleEl,
    msgEl,
    h('div', { className: 'confirm-actions' }, cancelBtn, okBtn),
  );
  d.addEventListener('cancel', (e) => {
    e.preventDefault(); // Esc → animated close, resolved as "no"
    settle(false);
  });
  d.addEventListener('click', (e) => {
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      settle(false); // backdrop click
    }
  });
  document.body.appendChild(d);
  return d;
}

/** Ask the user to confirm a destructive action. Resolves false on Esc/backdrop. */
export function confirmDialog(messageKey: LangKey): Promise<boolean> {
  dialog ??= build();
  // Never stack two prompts, and never let the closing timer of the last one
  // take this one away: whatever is still up is ended here and now.
  settle(false);
  finishClosing?.();
  titleEl.textContent = t('confirm_title');
  msgEl.textContent = t(messageKey);
  okBtn.textContent = t('confirm_ok');
  cancelBtn.textContent = t('confirm_cancel');
  dialog.showModal();
  requestAnimationFrame(() => dialog?.classList.add('open'));
  cancelBtn.focus();
  return new Promise((resolve) => {
    resolveOpen = resolve;
  });
}
