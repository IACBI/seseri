import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { fetchMock } from './upstream';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import worker from '../src/index';
import { readSidecar } from '../src/sidecar';

/**
 * Chapters and transcripts for hosts that send no CORS headers. The client
 * asked `/v1/feed` for them, which has refused every one since it started to
 * check that a body is a feed.
 */

const APP_ORIGIN = 'https://iacbi.github.io';
const HOST = 'https://cdn.example.com';
const CHAPTERS = { version: '1.2.0', chapters: [{ startTime: 0, title: 'Cold open' }] };
const VTT = 'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nHello.\n';
const SRT = '1\r\n00:00:00,000 --> 00:00:05,000\r\nHello.\r\n';

async function call(target: string, origin: string | null = APP_ORIGIN): Promise<Response> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request('https://api.test/v1/sidecar?url=' + encodeURIComponent(target), {
      headers: origin === null ? {} : { origin },
    }),
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

function serve(path: string, body: string | Uint8Array, headers: Record<string, string> = {}) {
  return fetchMock.get(HOST).intercept({ path }).reply(200, body, { headers });
}

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});
afterEach(() => fetchMock.assertNoPendingInterceptors());

describe('GET /v1/sidecar', () => {
  it('returns a chapter list, and only the chapters of it', async () => {
    serve('/c.json', JSON.stringify({ ...CHAPTERS, extra: 'x' }));
    const res = await call(HOST + '/c.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ chapters: CHAPTERS.chapters });
  });

  it.each([
    ['/t.vtt', VTT],
    ['/t.srt', SRT],
  ])('returns the transcript at %s as inert text', async (path, body) => {
    serve(path, body, { 'content-type': 'text/html' });
    const res = await call(HOST + path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN);
    expect(await res.text()).toBe(body);
  });

  it('decodes a transcript by the charset its host declares', async () => {
    const bytes = Uint8Array.from([...SRT.replace('Hello', 'G\xFCn')].map((c) => c.charCodeAt(0)));
    serve('/latin.srt', bytes, { 'content-type': 'text/plain; charset=windows-1252' });
    expect(await (await call(HOST + '/latin.srt')).text()).toContain('Gün.');
  });

  it.each([
    ['a page', '<!doctype html><title>x</title>'],
    ['a feed', '<rss><channel></channel></rss>'],
    ['other JSON', '{"secret":1}'],
    ['a JSON array', '[{"chapters":[]}]'],
    ['broken JSON', '{"chapters":['],
    ['prose that mentions an arrow', 'go from 00:01 --> there'],
    ['nothing', ''],
  ])('refuses %s', async (_name, body) => {
    serve('/x', body);
    expect((await call(HOST + '/x')).status).toBe(415);
  });

  it('refuses a file over the cap', async () => {
    serve('/big.vtt', VTT + 'x'.repeat(2 * 1024 * 1024));
    expect((await call(HOST + '/big.vtt')).status).toBe(413);
  });

  it('keeps the guards of the other proxy routes', async () => {
    expect((await call('http://127.0.0.1/c.json')).status).toBe(400);
    expect((await call(HOST + ':8443/c.json')).status).toBe(400);
    expect((await call(HOST + '/c.json', null)).status).toBe(403);
    fetchMock
      .get(HOST)
      .intercept({ path: '/hop' })
      .reply(302, '', { headers: { location: 'http://169.254.169.254/' } });
    expect((await call(HOST + '/hop')).status).toBe(502);
  });

  it('serves a repeat from the edge cache', async () => {
    serve('/once.vtt', VTT);
    expect((await call(HOST + '/once.vtt')).headers.get('x-seseri-cache')).toBe('miss');
    const again = await call(HOST + '/once.vtt');
    expect(again.headers.get('x-seseri-cache')).toBe('hit');
    expect(await again.text()).toBe(VTT);
  });

  it('never stores a file whose URL carries a credential', async () => {
    const url = HOST + '/paid.vtt?token=abc';
    serve('/paid.vtt?token=abc', VTT).times(2);
    for (let i = 0; i < 2; i++) {
      const res = await call(url);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-seseri-cache')).toBeNull();
    }
  });
});

describe('readSidecar', () => {
  it.each([
    ['a bare header', 'WEBVTT'],
    ['a titled header', 'WEBVTT - Episode 1\n'],
    ['leading blank lines', '\n\n' + VTT],
    ['cues with no number', '00:00:01,000 --> 00:00:02,000\nHi'],
    ['minutes only', '01:02.500 --> 01:04.000\nHi'],
  ])('accepts a transcript with %s', (_name, text) => {
    expect(readSidecar(text)?.body).toBe(text);
  });

  it('refuses a word that only starts like a header', () => {
    expect(readSidecar('WEBVTTX\n')).toBeNull();
  });
});
