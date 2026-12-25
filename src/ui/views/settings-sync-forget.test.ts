// @vitest-environment jsdom
/**
 * "Delete server data" said it had deleted the data whether or not the server
 * had answered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../confirm', () => ({ confirmDialog: async () => true }));
const said = vi.hoisted(() => vi.fn());
vi.mock('../toast', () => ({ toast: said }));
const forget = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../sync/transport', async (original) => ({
  ...(await original<typeof import('../../sync/transport')>()),
  SYNC_AVAILABLE: true,
}));
vi.mock('../../sync', async (original) => ({
  ...(await original<typeof import('../../sync')>()),
  forgetRemote: forget,
}));

import { applyLang, t } from '../../i18n';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { renderShell } from '../shell';
import { initSettingsView } from './settings';

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  said.mockClear();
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
