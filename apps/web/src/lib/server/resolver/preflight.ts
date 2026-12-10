/**
 * Phase 3: pre-flight URL validation — cheap HEAD/1-byte GET check that
 * verifies a resolved playback URL is actually reachable before the resolver
 * surfaces it to the player. A URL that resolves but doesn't play (dead URL)
 * is the silent killer: the player gets the URL, tries to load it, and sits
 * for DIRECT_LOAD_TIMEOUT_MS before falling back.
 *
 * The check is:
 *   - 800ms timeout (cheap — does not delay the resolver significantly)
 *   - 1-byte ranged GET (HEAD is often not supported by CDNs)
 *   - caches the verdict for 60s (same URL in a retry doesn't re-check)
 *   - Worker-proxied URLs (the /?u=... form) are checked directly — the
 *     Worker is our own infrastructure and should respond.
 *   - raw upstream URLs (no Worker) are NOT checked — the upstream may
 *     require specific headers/Referer that the check doesn't supply.
 *
 * The function NEVER throws — a check failure returns false (treat as
 * dead-URL) and the adapter's result is dropped so the fallback walk
 * continues to the next source.
 */

const PREFLIGHT_TIMEOUT_MS = 800;
const PREFLIGHT_CACHE_TTL_MS = 60_000;
const preflightCache = new Map<string, { ok: boolean; at: number }>();

/**
 * Check if a URL is reachable. Returns true if the URL responds with a
 * 2xx or 206 status, or if the check itself fails (fail-OPEN for non-Worker
 * URLs — we don't want to drop a URL just because our check can't reach it).
 *
 * For Worker-proxied URLs (containing `/?u=`), the check is authoritative:
 * if the Worker doesn't respond in 800ms, the URL is dead.
 *
 * For raw upstream URLs (no Worker), the check is advisory: fail-OPEN
 * (return true) — the upstream may need headers we don't supply.
 */
export async function preflightUrl(url: string): Promise<boolean> {
  // Only check Worker-proxied URLs (our own infrastructure).
  // Raw upstream URLs may need Referer/Origin headers — skip the check.
  if (!url.includes('/?u=') && !url.includes('?u=')) return true;

  // Check cache.
  const cached = preflightCache.get(url);
  if (cached && Date.now() - cached.at < PREFLIGHT_CACHE_TTL_MS) {
    return cached.ok;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PREFLIGHT_TIMEOUT_MS);
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const ok = res.ok || res.status === 206;
    preflightCache.set(url, { ok, at: Date.now() });
    return ok;
  } catch {
    // Timeout or network error — treat as dead-URL for Worker URLs.
    preflightCache.set(url, { ok: false, at: Date.now() });
    return false;
  }
}

/** Test helper: clear the pre-flight cache. */
export function clearPreflightCacheForTests(): void {
  preflightCache.clear();
}
