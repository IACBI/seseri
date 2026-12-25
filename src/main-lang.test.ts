// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ home: (): string => '', atBoot: [] as string[] }));
vi.mock('./styles/index.css', () => ({}));
vi.mock('./app', () => ({ boot: () => app.atBoot.push(app.home()) }));

/** Start the app, recording what the first paint has to go on in French. */
async function start(): Promise<void> {
  const { langDict } = await import('./i18n');
  app.home = () => langDict('fr').nav_home;
  await import('./main');
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  app.atBoot = [];
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fr-FR']);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('a first visit waits for its own language instead of flashing another', async () => {
  await start();
  await vi.waitFor(() => expect(app.atBoot).toEqual(['Accueil']));
});

it('and so does one whose saved language is not a language', async () => {
  localStorage.setItem('pp_settings', '{"lang":"xx"}');
  await start();
  await vi.waitFor(() => expect(app.atBoot).toEqual(['Accueil']));
});

it('starts in English when the language cannot be loaded', async () => {
  vi.doMock('./i18n/langs/fr', () => {
    throw new Error('offline');
  });
  await start();
  await vi.waitFor(() => expect(app.atBoot).toEqual(['Home']));
});

it('does not leave the page empty while a slow network holds the language', async () => {
  vi.doMock('./i18n/langs/fr', () => new Promise(() => undefined));
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  await start();
  expect(app.atBoot).toEqual([]);
  await vi.advanceTimersByTimeAsync(3000);
  expect(app.atBoot).toEqual(['Home']);
});
