// @vitest-environment jsdom
/**
 * "Delete server data" said it had deleted the data whether or not the server
 * had answered.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmed = vi.hoisted(() => vi.fn(async (_key: string) => true));
vi.mock('../confirm', () => ({ confirmDialog: confirmed }));
const said = vi.hoisted(() => vi.fn());
vi.mock('../toast', () => ({ toast: said }));
const forget = vi.hoisted(() => vi.fn(async () => true));
const link = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../sync/transport', async (original) => ({
  ...(await original<typeof import('../../sync/transport')>()),
  SYNC_AVAILABLE: true,
}));
vi.mock('../../sync', async (original) => ({
  ...(await original<typeof import('../../sync')>()),
  forgetRemote: forget,
  linkSync: link,
}));

import { applyLang, t } from '../../i18n';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { syncState } from '../../sync';
import { renderShell } from '../shell';
import { initSettingsView } from './settings';

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => said.mockClear());

// Once, as in the app: every further view would announce the same thing again.
beforeAll(async () => {
  settings.set({ ...DEFAULT_SETTINGS, lang: 'en' });
  await applyLang('en');
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  initSettingsView({ onDataCleared: () => undefined });
});

describe('deleting the server data', () => {
  it('says so once the server has done it', async () => {
    document.getElementById('btnSyncForget')?.click();
    await settle();
    expect(said).toHaveBeenCalledWith(t('toast_sync_forgotten'));
  });

  it('says it failed when it did', async () => {
    forget.mockResolvedValueOnce(false);
    document.getElementById('btnSyncForget')?.click();
    await settle();
    expect(said).toHaveBeenCalledTimes(1);
    expect(said).toHaveBeenCalledWith(t('toast_sync_forget_failed'), 'error');
  });
});

describe('server data deleted from another device', () => {
  const off = { linked: false, code: null, lastSyncAt: 0 };

  it('is announced once, and the status keeps saying why sync is off', () => {
    syncState.set({ ...off, status: 'deleted' });
    expect(said).toHaveBeenCalledTimes(1);
    expect(said).toHaveBeenCalledWith(t('sync_deleted'), 'error');
    expect(document.getElementById('syncStatus')?.textContent).toBe(t('sync_deleted'));

    syncState.set({ ...off, status: 'idle' });
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('does not call a code whose data was deleted paired', async () => {
    link.mockImplementationOnce(async () => {
      syncState.set({ ...off, status: 'deleted' });
      return true;
    });
    document.getElementById('btnSyncLinkGo')?.click();
    await settle();
    expect(said).not.toHaveBeenCalledWith(t('toast_sync_linked'));
  });
});

describe('stopping sync on this device', () => {
  it('asks first, because the pairing code goes with it', async () => {
    const paired = { linked: true, code: 'ABCD', lastSyncAt: 0, status: 'ok' } as const;
    syncState.set(paired);
    confirmed.mockResolvedValueOnce(false);
    document.getElementById('btnSyncUnlink')?.click();
    await settle();
    expect(confirmed).toHaveBeenCalledWith('confirm_sync_stop');
    expect(syncState().linked).toBe(true);

    document.getElementById('btnSyncUnlink')?.click();
    await settle();
    expect(syncState().linked).toBe(false);
  });
});
