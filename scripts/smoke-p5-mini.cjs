/* P5 smoke: play an episode, navigate home — playback continues and the
 * mini player appears; tapping it returns to the feed without reloading. */
const path = require('path');
const puppeteer = require('puppeteer-core');
const {
  launchOptions,
  makeWav,
  results,
  startServer,
  stopServer,
  waitServer,
} = require('./lib/harness.cjs');

const PORT = 5203;
const ORIGIN = `http://localhost:${PORT}`;
const SHOT_DIR = process.argv[2];

const WAV = makeWav();

const LOOKUP = {
  resultCount: 3,
  results: [
    { wrapperType: 'collection', kind: 'podcast', collectionId: 777000111, collectionName: 'Design Notes', artistName: 'Studio FM', artworkUrl100: '' },
    { wrapperType: 'podcastEpisode', trackId: 111, trackName: 'The grid is a promise you make to the reader', releaseDate: '2026-01-05T00:00:00Z', episodeUrl: 'https://api.allorigins.win/fake/ep1.wav', trackTimeMillis: 120000 },
    { wrapperType: 'podcastEpisode', trackId: 222, trackName: 'Typography as interface', releaseDate: '2026-02-11T00:00:00Z', episodeUrl: 'https://api.allorigins.win/fake/ep2.wav', trackTimeMillis: 120000 },
  ],
};

/** Range-capable, the way a podcast CDN is, or skipping forward goes nowhere. */
function serveAudio(req) {
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers().range || '');
  const headers = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' };
  if (!m) {
    return req.respond({ status: 200, contentType: 'audio/wav', headers, body: WAV }).catch(() => {});
  }
  const start = Number(m[1] || 0);
  const end = m[2] ? Math.min(Number(m[2]), WAV.length - 1) : WAV.length - 1;
  headers['content-range'] = `bytes ${start}-${end}/${WAV.length}`;
  return req
    .respond({ status: 206, contentType: 'audio/wav', headers, body: WAV.subarray(start, end + 1) })
    .catch(() => {});
}

(async () => {
  const server = startServer({ port: PORT });
  const { ok, finish } = results();
  let browser;
  try {
    await waitServer(ORIGIN + '/');
    browser = await puppeteer.launch(launchOptions());
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const u = req.url();
      try {
        if (u.includes('itunes.apple.com/lookup')) return req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(LOOKUP) }).catch(() => {});
        if (u.includes('/fake/ep')) return serveAudio(req);
        return req.continue().catch(() => {});
      } catch {}
    });

    // A headset or lock-screen button arrives as a call to one of these. A
    // headless browser gets no such buttons, so they are kept to be pressed here.
    await page.evaluateOnNewDocument(() => {
      window.headset = {};
      const set = MediaSession.prototype.setActionHandler;
      MediaSession.prototype.setActionHandler = function (name, fn) {
        window.headset[name] = fn;
        return set.call(this, name, fn);
      };
    });

    await page.goto(`${ORIGIN}/?podcast=777000111`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('.ep-item', { timeout: 20000 });
    await page.click('.ep-item');
    await page.waitForFunction(() => document.body.classList.contains('is-playing'), { timeout: 15000 });
    ok('episode playing', true);

    // Queue: toggle on the 2nd episode shows position chip, toggle off clears
    // (done here, while the feed's episode list is on screen)
    await page.click('.ep-item:nth-child(2) .ep-q-btn');
    const chip = await page.$eval('.ep-item:nth-child(2) .ep-q-btn', (b) => ({ q: b.classList.contains('queued'), txt: b.textContent.trim() }));
    ok('queue chip shows position', chip.q && chip.txt === '1', chip.txt);
    await page.click('.ep-item:nth-child(2) .ep-q-btn');
    const off = await page.$eval('.ep-item:nth-child(2) .ep-q-btn', (b) => b.classList.contains('queued'));
    ok('queue toggle off', !off);

    // Back to home — playback must survive
    await page.click('#backBtn');
    await page.waitForFunction(() => !document.body.classList.contains('feed-open'), { timeout: 8000 });
    await new Promise((r) => setTimeout(r, 1200));
    const state = await page.evaluate(() => ({
      hasTrack: document.body.classList.contains('has-track'),
      miniVisible: getComputedStyle(document.getElementById('miniPlayer')).display !== 'none',
      playing: document.body.classList.contains('is-playing'),
      title: document.getElementById('miniTitle')?.textContent,
    }));
    ok('home: playback continues', state.playing);
    ok('home: mini player visible', state.hasTrack && state.miniVisible, state.title);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-home-mini.png') });

    // Mini play button pauses without navigating
    await page.click('#miniPlay');
    await new Promise((r) => setTimeout(r, 500));
    const paused = await page.evaluate(() => !document.body.classList.contains('is-playing') && !document.body.classList.contains('feed-open'));
    ok('mini button pauses in place', paused);
    await page.click('#miniPlay');

    // The expand chevron (or title area) opens the Now Playing sheet — the bar
    // itself now hosts inline transport controls, so it is no longer a button.
    await page.click('#miniExpand');
    await page.waitForFunction(() => document.getElementById('npSheet')?.classList.contains('open'), { timeout: 8000 });
    const sheet = await page.evaluate(() => ({
      playing: document.body.classList.contains('is-playing'),
      open: document.getElementById('npSheet').classList.contains('open'),
      title: document.getElementById('nowTitle')?.textContent,
    }));
    ok('mini opens Now Playing sheet, still playing', sheet.playing && sheet.open, sheet.title);

    const press = (name) => page.evaluate((n) => window.headset[n]({ action: n }), name);
    const settles = (fn, ...args) =>
      page.waitForFunction(fn, { timeout: 8000 }, ...args).then(() => true, () => false);
    const title = () => page.$eval('#nowTitle', (e) => e.textContent);
    const at = () => page.$eval('#miniScrub', (e) => Number(e.getAttribute('aria-valuenow')));

    await press('pause');
    ok('headset: pause', await settles(() => !document.body.classList.contains('is-playing')));
    await press('play');
    ok('headset: play', await settles(() => document.body.classList.contains('is-playing')));

    const from = await at();
    await press('seekforward'); // 30 s of a 120 s episode
    const ahead = await settles(
      (v) => Number(document.getElementById('miniScrub').getAttribute('aria-valuenow')) > v + 15,
      from,
    );
    const far = await at();
    await press('seekbackward');
    const back = await settles(
      (v) => Number(document.getElementById('miniScrub').getAttribute('aria-valuenow')) < v,
      far,
    );
    ok('headset: skip forward and back', ahead && back, `${from}% → ${far}% → ${await at()}%`);

    const other = (was) => {
      const now = document.getElementById('nowTitle').textContent;
      return now !== was && document.body.classList.contains('is-playing');
    };
    const first = await title();
    await press('nexttrack');
    const moved = await settles(other, first);
    const second = await title();
    await press('previoustrack');
    const returned = await settles(other, second);
    ok('headset: next and previous episode', moved && returned && (await title()) === first, second);
    await page.close();

    // A host that is down long enough for every retry to fail (about 45 s), then
    // comes back: one press on play has to bring the episode back with it.
    let audioUp = false;
    const dead = await browser.newPage();
    await dead.setViewport({ width: 390, height: 844 });
    await dead.setBypassServiceWorker(true);
    await dead.setRequestInterception(true);
    dead.on('request', (req) => {
      const u = req.url();
      if (u.startsWith(ORIGIN)) return req.continue().catch(() => {});
      if (u.includes('itunes.apple.com/lookup')) return req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(LOOKUP) }).catch(() => {});
      if (u.includes('/fake/ep') && audioUp) return serveAudio(req);
      return req.abort().catch(() => {});
    });
    await dead.goto(`${ORIGIN}/?podcast=777000111`, { waitUntil: 'networkidle2' });
    await dead.bringToFront();
    await dead.waitForSelector('.ep-item', { timeout: 20000 });
    await dead.click('.ep-item:nth-child(2)');
    await dead.waitForSelector('.toast-error', { timeout: 90000 });
    const gaveUp = await dead.evaluate(() => !document.body.classList.contains('is-playing'));
    ok('dead stream: reported, and shown as paused', gaveUp);

    audioUp = true;
    await dead.click('#miniPlay');
    const revived = await dead
      .waitForFunction(
        () =>
          document.body.classList.contains('is-playing') &&
          Number(document.getElementById('miniScrub').getAttribute('aria-valuenow')) > 0,
        { timeout: 20000 },
      )
      .then(() => true, () => false);
    ok('dead stream: one press on play brings it back', revived);
  } catch (e) {
    ok('smoke run', false, e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    await stopServer(server);
    process.exit(finish());
  }
})();
