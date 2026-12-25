/**
 * The two small files an episode can point at: a Podcasting 2.0 chapter list
 * and a WebVTT or SRT transcript. `/v1/sidecar` returns these and nothing
 * else, which is why the answer is decided from the text and not from what the
 * upstream says it is.
 */

/** The client reads transcripts up to 2 MB and chapter lists up to 512 KB. */
export const SIDECAR_MAX_BYTES = 2 * 1024 * 1024;

/** `WEBVTT` alone, or followed by a space, a tab or a line end. */
const VTT_HEAD = /^WEBVTT(?=[ \t\r\n]|$)/;
/** An optional cue number, then a timing line. SRT has no other signature. */
const SRT_HEAD = /^(?:\d{1,9}[ \t]*\r?\n)?[ \t]*(?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3}[ \t]*-->/;

/**
 * The chapter list or transcript in `text`, with the content type to send it
 * under, or null when it is neither. A chapter document is rebuilt from its
 * `chapters` array, so nothing else that came with it is passed on.
 */
export function readSidecar(text: string): { body: string; type: string } | null {
  const trimmed = text.trimStart();
  if (VTT_HEAD.test(trimmed) || SRT_HEAD.test(trimmed)) {
    return { body: text, type: 'text/plain; charset=utf-8' };
  }
  if (!trimmed.startsWith('{')) return null;
  try {
    const { chapters } = JSON.parse(trimmed) as { chapters?: unknown };
    if (!Array.isArray(chapters)) return null;
    return { body: JSON.stringify({ chapters }), type: 'application/json; charset=utf-8' };
  } catch {
    return null;
  }
}
