/**
 * MovieBox gateway signing — the exact reverse-engineered protocol.
 *
 * Every request to the MovieBox BFF (TV + mobile) must carry TWO credentials
 * or the gateway answers `407 Signature invalid`:
 *
 *   1. `x-client-token` — the proof-of-client:
 *        `${ts},${md5(reverse(ts))}`            (ts = Date.now() string)
 *
 *   2. `x-tr-signature` — `${ts}|2|${base64(HMAC-MD5(key, canonical))}` over
 *      the SEVEN newline-separated canonical fields:
 *
 *        METHOD
 *        Accept          (exactly "application/json" — NO charset suffix)
 *        Content-Type    (exactly "application/json" — NO charset suffix)
 *        Content-Length  (decimal body length; "" for GET)
 *        TIMESTAMP       (epoch ms, the same ts as the token)
 *        BODY_MD5        (md5 hex of the body; "" for GET)
 *        /path?sorted_query   (query params sorted alphabetically by key)
 *
 * TRAPS baked into this module so callers cannot get them wrong:
 *   * the Content-Type/Accept strings never grow a "; charset=utf-8" suffix
 *     (the gateway compares the canonical string literally);
 *   * the query string in the canonical path is ALWAYS the sorted form, so
 *     the URL builder hands the fetch the same sorted query;
 *   * the HMAC key is the DECODED raw bytes of the base64 gateway secret
 *     (signing the base64 text itself produces 407s).
 *
 * Pure and dependency-light (node:crypto only) so the canonical-string
 * behavior is unit-testable under tsx.
 */

import { createHash, createHmac } from 'node:crypto';

/** The gateway secret (base64). DECODE to raw bytes before signing. */
const GATEWAY_KEY_B64 = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';

const gatewayKey = Buffer.from(GATEWAY_KEY_B64, 'base64');

/** The exact Accept/Content-Type the canonical string expects. */
export const MOVIEBOX_ACCEPT = 'application/json';
export const MOVIEBOX_CONTENT_TYPE = 'application/json';

/** md5 hex of a UTF-8 string. */
function md5Hex(value: string): string {
  return createHash('md5').update(value, 'utf8').digest('hex');
}

/**
 * The `x-client-token` proof-of-client: `<ts>,<md5 of the reversed ts>`.
 */
export function clientToken(ts: string): string {
  return `${ts},${md5Hex(ts.split('').reverse().join(''))}`;
}

/**
 * Builds the canonical string for one request and signs it.
 *
 * @param sortedQuery the SORTED query — WITHOUT the leading `?` (may be ''
 *                    for path-only endpoints); the caller MUST pass the
 *                    same sorted query it appends to the URL.
 * @param body        the raw JSON body string (POST only; '' for GET).
 */
export function xTrSignature(input: {
  ts: string;
  method: 'GET' | 'POST';
  path: string;
  sortedQuery?: string;
  body?: string;
}): string {
  const { ts, method, path } = input;
  const sortedQuery = input.sortedQuery ?? '';
  const body = input.body ?? '';
  const isGet = method === 'GET';
  const contentLength = isGet ? '' : String(Buffer.byteLength(body, 'utf8'));
  const bodyMd5 = isGet ? '' : md5Hex(body);
  const canonical = [
    method,
    MOVIEBOX_ACCEPT,
    MOVIEBOX_CONTENT_TYPE,
    contentLength,
    ts,
    bodyMd5,
    `${path}${sortedQuery ? `?${sortedQuery}` : ''}`,
  ].join('\n');
  const sig = createHmac('md5', gatewayKey).update(canonical, 'utf8').digest('base64');
  return `${ts}|2|${sig}`;
}

/**
 * Encodes query params SORTED alphabetically by key — the exact form the
 * canonical string (and therefore the signature) expects. Values are
 * URL-encoded; keys are plain.
 */
export function sortedQuery(params: Record<string, string>): string {
  return Object.keys(params)
    .sort()
    .map((key) => `${key}=${encodeURIComponent(params[key])}`)
    .join('&');
}
