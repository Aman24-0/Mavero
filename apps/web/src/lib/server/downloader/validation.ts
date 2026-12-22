// MAVERO downloader registry validation.
//
// Validates admin form submissions for download_providers. Mirrors the
// streaming registry's validation contract (StreamingValidationError +
// FormData parsers) but lives completely separately so the two registries
// can evolve without coupling.
//
// Enforced at the application layer (in addition to the DB CHECKs):
//   - name: required, 1-120 chars
//   - slug: required, lowercase-kebab-case, unique (DB-enforced)
//   - description, icon: optional short text
//   - enabled, is_default: booleans
//   - ordering: non-negative integer
//   - supports_movie, supports_tv: booleans
//   - type: 'embed' | 'json' | 'native' (default 'embed'; anything else
//     rejected)
//   - movie_url_template, tv_url_template: optional for type='native'
//     (the built-in scraper builds its own URLs), otherwise required when
//     the matching support flag is on; HTTPS-only, single-line, only the
//     known placeholders from DOWNLOAD_PLACEHOLDERS
//
// HTTPS enforcement + placeholder allowlist is duplicated here so an invalid
// submission is rejected with a friendly message BEFORE hitting Postgres
// (which would otherwise return a generic 23514 violation). The DB CHECKs
// remain as defense-in-depth.

import { DOWNLOAD_PLACEHOLDERS, type DownloadProviderType } from '$lib/shared/downloader';
import { validateIconUrl, IconValidationError } from '$lib/shared/icon-url';
// Phase 3 3-B: the slug/id primitives were byte-identical to streaming's —
// they now come from ONE shared implementation (error class parameterized).
import { makeSlugHelpers, makeIdParser } from '../validation-common';

export class DownloaderValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DownloaderValidationError';
  }
}

const { normalizeSlug, validateSlug } = makeSlugHelpers((message) => new DownloaderValidationError(message));
const parseId = makeIdParser((message) => new DownloaderValidationError(message));

function text(value: FormDataEntryValue | null, label: string, maxLength: number): string | null {
  const normalized = String(value ?? '').trim();
  if (!normalized) return null;
  if (normalized.length > maxLength) throw new DownloaderValidationError(`${label} must be ${maxLength} characters or fewer.`);
  return normalized;
}

function requiredText(value: FormDataEntryValue | null, label: string, maxLength: number): string {
  const normalized = text(value, label, maxLength);
  if (!normalized) throw new DownloaderValidationError(`${label} is required.`);
  return normalized;
}

function booleanValue(value: FormDataEntryValue | null, fallback = false): boolean {
  if (value === null) return fallback;
  return value === 'on' || value === 'true' || value === '1';
}

function nonNegativeInteger(value: FormDataEntryValue | null, label: string, fallback = 0): number {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) throw new DownloaderValidationError(`${label} must be a non-negative integer.`);
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new DownloaderValidationError(`${label} is invalid.`);
  return parsed;
}

export { normalizeSlug, validateSlug, parseId };

/**
 * Validate a single URL template.
 *
 * Rules:
 *   - Optional (may be null/empty).
 *   - Must be a single line (no \r or \n).
 *   - Must start with "https://" (case-insensitive) followed by at least one
 *     alphanumeric character (so "https://" alone is rejected).
 *   - If it contains a "{", every "{...}" group must be one of the known
 *     placeholders. Any "{...}" group whose content is not a known
 *     placeholder is rejected.
 *   - No "javascript:" or "data:" scheme may appear anywhere (defense in
 *     depth; the HTTPS prefix check already blocks these at the start).
 */
function urlTemplate(value: FormDataEntryValue | null, label: string): string | null {
  const normalized = text(value, label, 500);
  if (!normalized) return null;
  if (/[\r\n]/.test(normalized)) throw new DownloaderValidationError(`${label} must be a single line.`);
  if (!/^https:\/\/[a-z0-9]/i.test(normalized)) throw new DownloaderValidationError(`${label} must be an HTTPS URL starting with https://`);
  // Reject dangerous schemes anywhere in the string (defensive; the HTTPS
  // prefix already prevents them at position 0, but a misplaced "javascript:"
  // inside a query value is still suspicious).
  if (/\b(javascript|data|file|vbscript):/i.test(normalized)) throw new DownloaderValidationError(`${label} must not contain a javascript/data/file/vbscript scheme.`);
  // Validate every "{...}" group is a known placeholder.
  const placeholderRegex = /\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  const known = new Set<string>(DOWNLOAD_PLACEHOLDERS.map((p) => p.slice(1, -1)));
  while ((match = placeholderRegex.exec(normalized)) !== null) {
    const inner = match[1];
    if (!known.has(inner)) {
      throw new DownloaderValidationError(`${label} contains an unknown placeholder "{${inner}}". Allowed: ${[...known].map((k) => `{${k}}`).join(', ')}.`);
    }
  }
  return normalized;
}

/**
 * Parse the downloader capability `type` from the admin form.
 *
 * Rules (task contract):
 *   - 'embed', 'json' and 'native' are the ONLY accepted values.
 *   - Missing/empty defaults to 'embed' (backward-compatible with any
 *     pre-type form post).
 *   - Anything else is REJECTED with a friendly validation error BEFORE
 *     hitting Postgres (the DB CHECK remains defense-in-depth).
 */
function providerType(value: FormDataEntryValue | null): DownloadProviderType {
  const raw = String(value ?? '').trim();
  if (!raw) return 'embed';
  // STRICT exact match — the DB CHECK is `type in ('embed', 'json', 'native')`,
  // so any case-variant would only fail later at the database boundary with
  // a generic 23514 error. Reject it here with a friendly message instead.
  if (raw === 'embed' || raw === 'json' || raw === 'native') return raw;
  throw new DownloaderValidationError('Type must be one of Embed, JSON or Native.');
}

/**
 * Parse the create/update form for a download provider.
 *
 * Returns a normalized object suitable for insert/update — the caller decides
 * whether to pass it directly to Supabase (insert) or strip the id first
 * (update).
 */
export function parseDownloadProviderForm(form: FormData) {
  const supportsMovie = booleanValue(form.get('supports_movie'), true);
  const supportsTv = booleanValue(form.get('supports_tv'), true);
  if (!supportsMovie && !supportsTv) {
    throw new DownloaderValidationError('A downloader must support at least one of movie or TV.');
  }
  const type = providerType(form.get('type'));
  const movieUrlTemplate = urlTemplate(form.get('movie_url_template'), 'Movie URL template');
  const tvUrlTemplate = urlTemplate(form.get('tv_url_template'), 'TV URL template');
  // URL templates are REQUIRED for embed/json providers (the iframe/API
  // flow needs them). For type='native' they are OPTIONAL and unused — the
  // native scraper constructs its URLs itself (One Click scrapes
  // streamrip.fun through /api/downloader/oneclick), so the admin can edit a
  // native provider without inventing a template. When supplied, they are
  // still fully validated above (HTTPS + single-line + known placeholders).
  if (type !== 'native') {
    if (supportsMovie && !movieUrlTemplate) {
      throw new DownloaderValidationError('Movie URL template is required when movie support is enabled.');
    }
    if (supportsTv && !tvUrlTemplate) {
      throw new DownloaderValidationError('TV URL template is required when TV support is enabled.');
    }
  }
  return {
    name: requiredText(form.get('name'), 'Provider name', 120),
    slug: validateSlug(requiredText(form.get('slug'), 'Provider slug', 120), 'Provider slug'),
    description: text(form.get('description'), 'Description', 500),
    // FINDING-010 fix: validate icon as a URL (http/https only).
    // Previously this was loose `text()` validation that accepted
    // arbitrary strings — the seed value was the literal string
    // 'download', which rendered as raw text in the admin list and
    // was never rendered on the user side.
    //
    // Now: the icon must be a valid http/https URL (or null/empty for
    // no icon). The renderer (DownloaderIcon.svelte) shows a safe
    // fallback lucide icon when the field is null or the URL fails
    // to load.
    icon: parseIconField(form.get('icon')),
    enabled: booleanValue(form.get('enabled')),
    is_default: booleanValue(form.get('is_default')),
    ordering: nonNegativeInteger(form.get('ordering'), 'Ordering'),
    supports_movie: supportsMovie,
    supports_tv: supportsTv,
    movie_url_template: movieUrlTemplate,
    tv_url_template: tvUrlTemplate,
    type,
  };
}

/**
 * FINDING-010 fix: parse + validate the icon field as a URL.
 * Returns the validated URL string, or null if the field is empty.
 * @throws DownloaderValidationError if the URL is non-empty but invalid.
 */
function parseIconField(value: FormDataEntryValue | null): string | null {
  try {
    return validateIconUrl(value as string);
  } catch (err) {
    if (err instanceof IconValidationError) {
      throw new DownloaderValidationError(err.message);
    }
    throw new DownloaderValidationError('Icon URL is invalid.');
  }
}
