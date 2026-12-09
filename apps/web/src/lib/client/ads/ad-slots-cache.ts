/**
 * Shared client cache for enabled ad slots + the master adsEnabled flag.
 * Fetches /api/ads/slots ONCE per page load (deduped — multiple AdSlot
 * instances share the single request). Returns a Map keyed by placement so
 * each AdSlot reads its own config in O(1), plus the master flag. Never
 * throws — a fetch failure resolves to an empty map + adsEnabled=false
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

export type AdSlotsCacheResult = {
  map: Map<string, CachedAdSlot>;
  adsEnabled: boolean;
};

let cachePromise: Promise<AdSlotsCacheResult> | null = null;

export function getAdSlotsCache(): Promise<AdSlotsCacheResult> {
  if (cachePromise) return cachePromise;
  cachePromise = (async () => {
    if (typeof window === 'undefined') return { map: new Map(), adsEnabled: false };
    try {
      const res = await fetch('/api/ads/slots');
      if (!res.ok) return { map: new Map(), adsEnabled: false };
      const body = (await res.json()) as { slots?: CachedAdSlot[]; adsEnabled?: boolean };
      const map = new Map<string, CachedAdSlot>();
      for (const s of body.slots ?? []) map.set(s.placement, s);
      return { map, adsEnabled: body.adsEnabled ?? false };
    } catch {
      return { map: new Map(), adsEnabled: false };
    }
  })();
  // Allow re-fetch on the NEXT page load (after navigation settles).
  if (typeof window !== 'undefined') {
    setTimeout(() => { cachePromise = null; }, 60_000);
  }
  return cachePromise;
}

/**
 * Back-compat: returns just the slots Map (callers that don't need the
 * master flag). Prefer getAdSlotsCache() for new code.
 */
export function getAdSlotsMap(): Promise<Map<string, CachedAdSlot>> {
  return getAdSlotsCache().then((r) => r.map);
}

/** Test helper: reset the cache. */
export function resetAdSlotsCacheForTests(): void {
  cachePromise = null;
}
