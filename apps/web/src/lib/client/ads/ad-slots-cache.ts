/**
 * Shared client cache for enabled ad slots. Fetches /api/ads/slots ONCE per
 * page load (deduped — multiple AdSlot instances on a page share the single
 * request). Returns a Map keyed by placement so each AdSlot reads its own
 * config in O(1). Never throws — a fetch failure resolves to an empty map
 * (ads simply do not render).
 */
export type CachedAdSlot = {
  placement: string;
  kind: string;
  slot_key: string;
  script_url: string;
  container_id: string | null;
  width: number | null;
  height: number | null;
};

let cachePromise: Promise<Map<string, CachedAdSlot>> | null = null;

export function getAdSlotsMap(): Promise<Map<string, CachedAdSlot>> {
  if (cachePromise) return cachePromise;
  cachePromise = (async () => {
    if (typeof window === 'undefined') return new Map();
    try {
      const res = await fetch('/api/ads/slots');
      if (!res.ok) return new Map();
      const body = (await res.json()) as { slots?: CachedAdSlot[] };
      const map = new Map<string, CachedAdSlot>();
      for (const s of body.slots ?? []) map.set(s.placement, s);
      return map;
    } catch {
      return new Map();
    }
  })();
  // Allow re-fetch on the NEXT page load (after navigation settles).
  if (typeof window !== 'undefined') {
    setTimeout(() => { cachePromise = null; }, 60_000);
  }
  return cachePromise;
}

/** Test helper: reset the cache. */
export function resetAdSlotsCacheForTests(): void {
  cachePromise = null;
}
