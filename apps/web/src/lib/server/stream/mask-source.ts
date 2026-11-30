/**
 * Phase 2 — rewrite every client-facing URL in a resolved source to its opaque
 * `/api/playback/stream/<id>` form. A no-op when masking is disabled, so the
 * call site needs no branching.
 *
 * Masked: `source.url` (the primary) and `source.metadata.servers[].url` (the
 * Server-sheet rows). Everything else (labels, protocols, subtitles) is copied
 * through untouched.
 */

import { maskMediaUrl } from './token';

type AnyRecord = Record<string, unknown>;

export function maskSourceUrls<T>(source: T): T {
  if (!source || typeof source !== 'object') return source;
  const out = { ...(source as AnyRecord) } as AnyRecord;

  // Embed sources are iframe URLs consumed by the browser, not media fetched by
  // the player engines. Masking one would send the iframe to /api/playback/stream/<id>,
  // which redirects to the Worker — the Worker then proxies an HTML page and the
  // embed dies. Embeds stay untouched.
  if (out.type === 'embed') return source;

  if (typeof out.url === 'string') out.url = maskMediaUrl(out.url);

  const metadata = out.metadata;
  if (metadata && typeof metadata === 'object') {
    const meta = { ...(metadata as AnyRecord) } as AnyRecord;
    if (Array.isArray(meta.servers)) {
      meta.servers = (meta.servers as AnyRecord[]).map((server) => {
        if (!server || typeof server !== 'object') return server;
        const row = { ...server } as AnyRecord;
        if (typeof row.url === 'string') row.url = maskMediaUrl(row.url);
        return row;
      });
    }
    out.metadata = meta;
  }

  return out as T;
}
