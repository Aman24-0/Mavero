/**
 * Forced-source URL codes — the owner's exact mapping.
 *
 * The LAST path segment of a watch URL can carry a one/two-letter source
 * code that forces the player to START from exactly that source:
 *
 *   TV / anime episode:  /watch/{routeType}/{tmdbId}/{season}/{episode}/{code}
 *   Movie:               /watch/{routeType}/{tmdbId}/{code}
 *
 * Behaviour contract (owner spec, 2026-12-25):
 *   - code PRESENT and known → the player starts from that source's rows.
 *     If that source yields nothing for the title, the resolver's normal
 *     health-ranked fallback walks on (playback never breaks).
 *   - code ABSENT → today's behaviour (admin default source).
 *   - code INVALID/UNKNOWN → ignored (treated as no code), never a 404.
 *   - The forced source is never persisted as a user preference — it only
 *     orders the INITIAL resolution for that pageview.
 *
 * The code resolves to a streaming source BY ITS NAME (the admin-configured
 * `streaming_sources.name` — Tungsten, Plutonium, …). Name matching is
 * normalization-based (case/punctuation-insensitive) so "DirectStream",
 * "direct-stream" or "direct_stream" in the admin config all resolve.
 * A code whose source is missing/disabled from the public config resolves
 * to nothing → the player keeps today's default-source behaviour.
 */

/** The owner's exact codes — the last path segment IS the source. */
export const SOURCE_CODES = {
  ts: 'Tungsten',
  pt: 'Plutonium',
  ds: 'DirectStream',
  mt: 'Methane',
  vb: 'Vibranium',
  ne: 'Neon',
  cp: 'Copper',
  cb: 'Cobalt',
  mc: 'Mercury',
  bn: 'Boron',
} as const;

export type SourceCode = keyof typeof SOURCE_CODES;

export const SOURCE_CODE_VALUES = Object.keys(SOURCE_CODES) as SourceCode[];

/** 'ts' → 'Tungsten'; null when the segment is not a known code (ignore it). */
export function resolveSourceCode(raw: string | null | undefined): SourceCode | null {
  const code = (raw ?? '').trim().toLowerCase();
  if (!code || code.length > 3) return null;
  return Object.prototype.hasOwnProperty.call(SOURCE_CODES, code) ? (code as SourceCode) : null;
}

/** Normalized comparison key: lowercase, letters/digits only. */
export function normalizeSourceKey(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** 'Tungsten' (or 'tungsten'/'tung-sten') → 'ts'; null when no code matches. */
export function codeForSourceName(name: string | null | undefined): SourceCode | null {
  const key = normalizeSourceKey(name);
  if (!key) return null;
  for (const [code, sourceName] of Object.entries(SOURCE_CODES)) {
    if (normalizeSourceKey(sourceName) === key) return code as SourceCode;
  }
  return null;
}

/**
 * Minimal source-lookup shape (the public streaming config's sources rows
 * carry exactly these two identity fields).
 */
export type SourceIdentityLike = { id: string; name: string; slug?: string | null };

/**
 * Resolves a forced-source NAME to the streaming_sources.id of a PUBLIC,
 * currently-listed source (name OR slug, normalized). Returns null when the
 * name matches nothing public → the player falls through to today's
 * default-source selection (never breaks playback).
 */
export function sourceIdForPreferredSource(
  preferredName: string | null | undefined,
  sources: ReadonlyArray<SourceIdentityLike> | undefined,
): string | null {
  const key = normalizeSourceKey(preferredName);
  if (!key || !sources?.length) return null;
  for (const source of sources) {
    if (normalizeSourceKey(source.name) === key || normalizeSourceKey(source.slug) === key) {
      return source.id;
    }
  }
  return null;
}
