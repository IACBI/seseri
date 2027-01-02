// @vitest-environment jsdom
/**
 * The two dialogs that return an answer, across a quick reopen.
 *
 * Both close after a 180 ms animation. Opening one again inside it left the old
 * timer running: it closed the new question, whose promise then never settled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirmDialog } from './confirm';
import { numberPrompt } from './number-prompt';

/** jsdom has no modal dialogs; this is the part of them the app relies on. */
let opener: Element | null = null;
HTMLDialogElement.prototype.showModal = function (): void {
  opener = document.activeElement;
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function (): void {
  this.removeAttribute('open');
  (opener as HTMLElement | null)?.focus();
};

const SLEEP = {
  titleKey: 'sleep_timer',
  labelKey: 'sleep_custom_label',
  min: 1,
  max: 600,
  initial: 45,
} as const;

const el = <T extends HTMLElement>(sel: string): T => document.querySelector<T>(sel) as T;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('confirmDialog', () => {
  it('survives being reopened while the last one is still closing', async () => {
    const first = confirmDialog('confirm_unsubscribe');
    el('.confirm-cancel').click();
    const second = confirmDialog('confirm_clear_all');
    await expect(first).resolves.toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    expect(el<HTMLDialogElement>('.confirm-dialog').open).toBe(true);

    el('.confirm-ok').click();
    await vi.advanceTimersByTimeAsync(500);
    await expect(second).resolves.toBe(true);
    expect(el<HTMLDialogElement>('.confirm-dialog').open).toBe(false);
  });

  it('gives its answer once focus is back on the button that asked', async () => {
    const asker = document.createElement('button');
    document.body.append(asker);
    asker.focus();
    let focused: Element | null = null;
    void confirmDialog('confirm_unsubscribe').then(() => {
      focused = document.activeElement;
    });
    el('.confirm-ok').click();
    await vi.advanceTimersByTimeAsync(500);
    expect(focused).toBe(asker);
  });

  it('describes itself with the question', () => {
    void confirmDialog('confirm_unsubscribe');
    const id = el('.confirm-dialog').getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(id)?.className).toBe('confirm-msg');
    el('.confirm-cancel').click();
  });
});

describe('numberPrompt', () => {
  const box = (): HTMLInputElement => el<HTMLInputElement>('#numPromptInput');
  const ok = (): HTMLButtonElement => el<HTMLButtonElement>('.num-prompt .btn-primary');
  const dialog = (): HTMLDialogElement => el<HTMLDialogElement>('.num-prompt');

  it('does not take an emptied box for the smallest number', async () => {
    const answer = vi.fn();
    void numberPrompt(SLEEP).then(answer);
    box().value = '';
    ok().click();
    await vi.advanceTimersByTimeAsync(500);

    expect(answer).not.toHaveBeenCalled();
    expect(dialog().open).toBe(true);
    expect(box().getAttribute('aria-invalid')).toBe('true');
    // Says what is wrong, where a screen reader and the eye both find it.
    const error = document.getElementById(box().getAttribute('aria-describedby') ?? '');
    expect(error?.textContent).toBe('Enter a number from 1 to 600.');
    box().dispatchEvent(new Event('input'));
    expect(error?.textContent).toBe('');

    box().value = '20';
    ok().click();
    await vi.advanceTimersByTimeAsync(500);
    expect(answer).toHaveBeenCalledWith(20);
  });

  it('survives being reopened while the last one is still closing', async () => {
    const first = numberPrompt(SLEEP);
    ok().click();
    const second = numberPrompt(SLEEP);
    await expect(first).resolves.toBe(45);

    await vi.advanceTimersByTimeAsync(500);
    expect(dialog().open).toBe(true);
    ok().click();
    await vi.advanceTimersByTimeAsync(500);
    await expect(second).resolves.toBe(45);
  });
});
