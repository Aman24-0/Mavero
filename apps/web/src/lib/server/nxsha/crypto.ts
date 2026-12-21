/**
 * Nxsha LEGACY crypto (2026-12-03) — fallback path only since v8 (2026-12-22).
 *
 * The API uses OpenSSL's legacy "Salted__" envelope:
 *   AES-256-CBC, key+iv derived with EVP_BytesToKey(MD5, passphrase, salt),
 *   body = "Salted__" + 8-byte salt + ciphertext, base64 → URL-safe.
 *
 * 2026-12-22 — v8: the provider moved to a WASM cipher (key inside the
 * binary, "v8." prefix on every payload). The PRIMARY decrypt path is now the
 * Worker's WASM instance (cloudflare-stream-proxy/nxsha-v8.ts, helpers d1/f6);
 * this file survives as the FALLBACK for OLD payloads: when a response still
 * carries the legacy `{ _hash }` envelope, client.ts decrypts it here — the
 * `vN.` version-marker strip below stays authoritative for that path. A "v8."
 * blob can NOT be decrypted by this file and must never reach it (the client
 * logs loudly and returns empty instead of feeding it here).
 *
 * Node's crypto does this natively, so NO crypto-js dependency is needed — the
 * resolver runs on Node (Netlify), not in a Worker.
 *
 * Verified against the live API (2026-12-03): a payload produced here was
 * accepted and the response began with "U2FsdGVkX1" (= "Salted__"), the exact
 * same envelope.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const SALT_HEADER = Buffer.from('Salted__');

function deriveKey(passphrase: string, salt: Buffer, keyLen = 32, ivLen = 16): { key: Buffer; iv: Buffer } {
  let derived = Buffer.alloc(0);
  let previous = Buffer.alloc(0);
  while (derived.length < keyLen + ivLen) {
    previous = createHash('md5').update(Buffer.concat([previous, Buffer.from(passphrase, 'utf8'), salt])).digest();
    derived = Buffer.concat([derived, previous]);
  }
  return { key: derived.subarray(0, keyLen), iv: derived.subarray(keyLen, keyLen + ivLen) };
}

/** JSON → URL-safe base64 "Salted__" envelope. */
export function encryptPayload(payload: unknown, passphrase: string): string {
  const salt = randomBytes(8);
  const { key, iv } = deriveKey(passphrase, salt);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const body = Buffer.concat([SALT_HEADER, salt, cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return body.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** URL-safe base64 envelope → parsed JSON. Returns null on any failure.
 *
 * 2026-12-21 — the API now prefixes payloads with a VERSION MARKER before the
 * base64 body (production evidence: "v8.wYI8jTFgHKVrv…", length 8838 — every
 * scraper returned nothing because the decode never matched "Salted__").
 * A leading `v<digits>.` marker is stripped BEFORE decoding; the SALT_HEADER
 * check stays authoritative after the strip (never weakened). When the check
 * still fails, the detected version + the first 16 decoded bytes are logged as
 * hex so the next format change is obvious in the logs. */
export function decryptPayload<T = unknown>(hash: string, passphrase: string): T | null {
  try {
    // (1a) Strip a leading version marker ("v8.", "v9.", …) before decoding.
    const versionMatch = /^v(\d+)\./i.exec(hash);
    const version = versionMatch ? `v${versionMatch[1]}` : 'none';
    const stripped = versionMatch ? hash.slice(versionMatch[0].length) : hash;
    let standard = stripped.replace(/-/g, '+').replace(/_/g, '/');
    while (standard.length % 4 !== 0) standard += '=';
    const raw = Buffer.from(standard, 'base64');
    // (1c) The SALT_HEADER check is unchanged — still authoritative.
    if (raw.length <= 16 || !raw.subarray(0, 8).equals(SALT_HEADER)) {
      // (1b)+(1d) Diagnostic: the detected version + the first 16 decoded
      // bytes as hex, so the owner can compare against "Salted__"
      // (53616c7465645f5f) directly in the logs.
      console.warn(`[nxsha] decrypt FAILED — version prefix: ${version}, decoded length: ${raw.length}, first 16 bytes: ${raw.subarray(0, 16).toString('hex')} (expected Salted__ = 53616c7465645f5f)`);
      return null;
    }
    const salt = raw.subarray(8, 16);
    const { key, iv } = deriveKey(passphrase, salt);
    const decipher = createDecipheriv('aes-256-cbc', key, iv);
    const plain = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as T;
  } catch (error) {
    console.warn('[nxsha] decrypt threw —', error instanceof Error ? error.message : String(error));
    return null;
  }
}
