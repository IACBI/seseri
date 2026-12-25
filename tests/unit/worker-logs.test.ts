import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Cloudflare's invocation log records the headers of every request. The sync id
 * travels in one and is the bearer token for the row, and `cf-connecting-ip` is
 * the listener's address; neither name is among those Cloudflare redacts. The
 * log is on unless it is switched off, so leaving the setting out is a leak.
 */
const file = new URL('../../worker/wrangler.jsonc', import.meta.url);
const { config, error } = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync(file, 'utf8'));
const seen = (config as { observability?: Record<string, unknown> }).observability;

describe('what Cloudflare keeps of a request to the Worker', () => {
  it('is no log of the request itself, only what the Worker reports', () => {
    expect(error).toBeUndefined();
    expect(seen?.['logs']).toEqual({ enabled: true, invocation_logs: false });
  });

  it('is never a feed address', () => {
    expect(seen?.['redact_query_string']).toBe(true);
  });

  it('is not a trace either', () => {
    expect(seen?.['traces']).toBeUndefined();
  });
});
