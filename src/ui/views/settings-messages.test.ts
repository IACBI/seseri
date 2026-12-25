// @vitest-environment jsdom
/**
 * What Settings says after doing something. Clearing progress said nothing, and
 * "Backup restored" was shown to a page that reloaded in the same breath.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() => vi.fn(async (_key: string) => true));
vi.mock('../confirm', () => ({ confirmDialog: asked }));
const said = vi.hoisted(() => vi.fn());
vi.mock('../toast', () => ({ toast: said }));

import { applyLang, t } from '../../i18n';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { syncState } from '../../sync';
import { renderShell } from '../shell';
import { initSettingsView } from './settings';

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function open(): void {
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  initSettingsView({ onDataCleared: () => undefined });
}

beforeEach(async () => {
  said.mockClear();
  sessionStorage.clear();
  settings.set({ ...DEFAULT_SETTINGS, lang: 'en' });
  await applyLang('en');
});

describe('settings', () => {
  it('says that the progress was cleared', async () => {
    open();
    document.getElementById('btnClearProgress')?.click();
    await settle();
    expect(said).toHaveBeenCalledWith(t('toast_progress_cleared'));
  });

  it('says beforehand that clearing progress reaches the paired devices', async () => {
    open();
    document.getElementById('btnClearProgress')?.click();
    expect(asked).toHaveBeenLastCalledWith('confirm_clear_progress');

    const unpaired = syncState();
    syncState.set({ ...unpaired, linked: true });
    document.getElementById('btnClearProgress')?.click();
    expect(asked).toHaveBeenLastCalledWith('confirm_clear_progress_synced');
    await settle();
    syncState.set(unpaired);
  });

  it('says that a backup was restored on the page that comes up after it, once', async () => {
    sessionStorage.setItem('pp_restored', '1'); // what the restore leaves before it reloads
    open();
    await settle();
    expect(said).toHaveBeenCalledWith(t('json_imported'));

    said.mockClear();
    open();
    await settle();
    expect(said).not.toHaveBeenCalled();
  });

  it('names the accent colours in the interface language', async () => {
    open();
    const names = (): Array<string | null> =>
      [...document.querySelectorAll('.s-color-swatch')].map((s) => s.getAttribute('aria-label'));
    expect(names()).toContain('Amber');
    await applyLang('tr');
    expect(names()).toContain('Kehribar');
    expect(names()).not.toContain('Amber');
  });
});
