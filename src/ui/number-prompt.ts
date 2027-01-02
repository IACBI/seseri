/**
 * Numeric prompt in the same dialog as confirm.ts — used for the sleep timer's
 * custom duration. Here Enter confirms, since nothing destructive happens.
 */

import { h } from './h';
import { t } from '../i18n';
import type { LangKey } from '../i18n/types';
import { dialogShell, type DialogShell } from './dialog-shell';

interface Opts {
  titleKey: LangKey;
  labelKey: LangKey;
  min: number;
  max: number;
  initial: number;
}

let shell: DialogShell | null = null;
let titleEl: HTMLHeadingElement;
let labelEl: HTMLLabelElement;
let input: HTMLInputElement;
let errorEl: HTMLParagraphElement;
let okBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;
let resolveOpen: ((value: number | null) => void) | null = null;
let bounds = { min: 1, max: 600 };

function settle(value: number | null): void {
  const resolve = resolveOpen;
  if (!resolve) return;
  resolveOpen = null;
  shell?.close(() => resolve(value));
}

function setError(text: string): void {
  errorEl.textContent = text;
  errorEl.hidden = !text;
  if (text) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function accept(): void {
  const n = Math.round(Number(input.value));
  // `Number('')` is 0, which the clamp below would turn into the minimum: an
  // emptied box used to start a one-minute timer nobody asked for.
  if (!input.value.trim() || !Number.isFinite(n)) {
    setError(t('num_range', bounds.min, bounds.max));
    input.focus();
    return;
  }
  settle(Math.max(bounds.min, Math.min(bounds.max, n)));
}

function build(): DialogShell {
  titleEl = h('h2', { className: 'confirm-title', id: 'numPromptTitle' });
  input = h('input', {
    className: 'text-input num-prompt-input',
    type: 'number',
    id: 'numPromptInput',
    attrs: { inputmode: 'numeric', 'aria-describedby': 'numPromptError' },
  });
  labelEl = h('label', { className: 'num-prompt-label', attrs: { for: 'numPromptInput' } });
  errorEl = h('p', { className: 'field-error', id: 'numPromptError', role: 'alert' });
  okBtn = h('button', { className: 'btn btn-primary', type: 'button', on: { click: accept } });
  cancelBtn = h('button', { className: 'btn', type: 'button', on: { click: () => settle(null) } });
  input.addEventListener('input', () => setError(''));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      accept();
    }
  });
  return dialogShell(
    { className: 'num-prompt', labelledBy: 'numPromptTitle', onDismiss: () => settle(null) },
    titleEl,
    labelEl,
    input,
    errorEl,
    h('div', { className: 'confirm-actions' }, cancelBtn, okBtn),
  );
}

/** Resolves the clamped number, or null when dismissed. */
export function numberPrompt(opts: Opts): Promise<number | null> {
  shell ??= build();
  settle(null);
  bounds = { min: opts.min, max: opts.max };
  titleEl.textContent = t(opts.titleKey);
  labelEl.textContent = t(opts.labelKey);
  input.min = String(opts.min);
  input.max = String(opts.max);
  input.value = String(opts.initial);
  setError('');
  okBtn.textContent = t('confirm_ok');
  cancelBtn.textContent = t('confirm_cancel');
  shell.open(input);
  input.select();
  return new Promise((resolve) => {
    resolveOpen = resolve;
  });
}
