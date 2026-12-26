// EMBED-FIRST RESOLVE regression test (2026-12-26 — embed playback fixes, Part A).
//
// Proves the two-phase resolve contract in PlaybackManager:
//   1. phase:'embed' (P1, fast) mounts the embed source WITHOUT waiting for the
//      slow full resolve (P2) — measured: source ready while P2 is still in flight.
//   2. A `pending: true` P1 falls through to P2 (the authoritative full resolve) —
//      the forced-`ds` DirectStream case (waiting for phase 2 is expected).
//   3. The P2 background result is MERGED into the phase-2 cache: a subsequent
//      loadSource for the same identity mounts it instantly, with NO second
//      resolver POST (the DirectStream fan-out result arrives "in the source list").
//   4. The manager sends `phase: 'embed'` on P1 and NO phase on P2 — a resolver
//      without the phase extension keeps working through the P2 path unchanged.
//   5. A P2 failure after a P1 mount is silent (playback already works).
//
// Run: pnpm exec tsx --tsconfig ./tsconfig.test.json scripts/embed_first_resolve_test.ts

import assert from 'node:assert/strict';
import type { PlayerSource } from '$lib/shared/player';
import { PlaybackManager, type ResolverRequest } from '$lib/client/player/PlaybackManager';

function makeSource(overrides: Partial<PlayerSource> = {}): PlayerSource {
  return {
    type: 'embed',
    url: 'https://example.test/embed/movie/550',
    providerId: '00000000-0000-4000-8000-000000000001',
    sourceId: '00000000-0000-4000-8000-000000000002',
    mediaType: 'movie',
    ...overrides,
  };
}

type Call = { body: Record<string, unknown> };

function makeResolverRequest(sourceId: string): ResolverRequest {
  return { sourceId, contentId: '550', mediaType: 'movie' };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── §1: P1 mounts instantly; P2 lands later and is merged ───────────────

{
  const embedSource = makeSource({ sourceId: 'embed-aaa' });
  const directSource = makeSource({ sourceId: 'direct-bbb', type: 'direct', url: 'https://cdn.example.test/hls/movie.m3u8' });
  const calls: Call[] = [];
  let p2Released = false;
  let releaseP2!: () => void;
  const p2Gate = new Promise<void>((resolve) => { releaseP2 = resolve; });

  const manager = new PlaybackManager({
    fetcher: async (_input, init) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>;
      calls.push({ body });
      if (body.phase === 'embed') {
        // P1 — instant template resolution (zero network on the real server).
        return new Response(JSON.stringify({ ok: true, phase: 'embed', source: embedSource }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
      }
      // P2 — the slow DirectStream fan-out: gated until the test says so.
      await p2Gate;
      return new Response(JSON.stringify({ ok: true, source: directSource }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
    },
  });

  const startedAt = Date.now();
  await manager.loadSource(makeResolverRequest('embed-aaa'), 0, true);
  const mountMs = Date.now() - startedAt;

  assert.equal(manager.getSource()?.sourceId, embedSource.sourceId, '§1a the embed source is mounted');
  assert.ok(mountMs < 500, `§1b the embed mounts without waiting for P2 (mounted in ${mountMs}ms)`);
  assert.equal(calls.length, 2, '§1c both phases were dispatched in parallel');
  assert.equal(calls[0].body.phase, 'embed', '§1d the fast phase is requested with phase:"embed"');
  assert.equal(calls[1].body.phase, undefined, '§1e the slow phase sends NO phase (old full-resolve contract)');
  assert.equal(calls[1].body.fast, true, '§1f the slow phase keeps the fast flag (unchanged)');
  assert.equal(manager.getState().resolutionState, 'ready', '§1g resolution state is ready');

  // Release P2 (the fan-out "lands") — the result must merge silently.
  releaseP2();
  await sleep(30);
  assert.equal(manager.getState().state, 'embed-loading', '§1h the merge never touches the active session state');
  assert.equal(manager.getSource()?.sourceId, embedSource.sourceId, '§1i the merge never switches the playing source');

  // The merged DirectStream result is now available: switching to it is
  // instant and consumes NO additional resolver call.
  const callsBefore = calls.length;
  const switchStartedAt = Date.now();
  await manager.loadSource(makeResolverRequest('direct-bbb'), 0, false);
  const switchMs = Date.now() - switchStartedAt;
  assert.equal(manager.getSource()?.sourceId, directSource.sourceId, '§1j the merged DirectStream source mounts on switch');
  assert.equal(calls.length, callsBefore, '§1k the switch to the merged source performs NO second resolver POST');
  assert.ok(switchMs < 500, `§1l the merged-source switch is instant (mounted in ${switchMs}ms)`);
}

// ─── §2: pending P1 → P2 authoritative (forced DirectStream path) ─────────

{
  const directSource = makeSource({ sourceId: 'ds-ccc', type: 'direct', url: 'https://cdn.example.test/hls/movie.m3u8' });
  const calls: Call[] = [];
  const manager = new PlaybackManager({
    fetcher: async (_input, init) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>;
      calls.push({ body });
      if (body.phase === 'embed') {
        // The requested source is DirectStream — the fast phase does not apply.
        return new Response(JSON.stringify({ ok: true, phase: 'embed', pending: true }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
      }
      return new Response(JSON.stringify({ ok: true, source: directSource }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
    },
  });
  await manager.loadSource(makeResolverRequest('ds-ccc'), 0, true);
  assert.equal(manager.getSource()?.sourceId, directSource.sourceId, '§2a a pending fast phase falls through to the full resolve');
  assert.equal(calls.filter((c) => c.body.phase === 'embed').length, 1, '§2b the fast phase was attempted once');
}

// ─── §3: P2 failure after a P1 mount is silent ────────────────────────────

{
  const embedSource = makeSource({ sourceId: 'embed-ddd' });
  const manager = new PlaybackManager({
    fetcher: async (_input, init) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>;
      if (body.phase === 'embed') {
        return new Response(JSON.stringify({ ok: true, phase: 'embed', source: embedSource }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
      }
      return new Response(JSON.stringify({ ok: false, error: { code: 'RESOLUTION_TIMEOUT', message: 'The resolver deadline expired.' } }), { status: 504, headers: { 'content-type': 'application/json' } }) as unknown as Response;
    },
  });
  await manager.loadSource(makeResolverRequest('embed-ddd'), 0, true);
  await sleep(900); // the P2 retry ladder (500ms + 1200ms gates) partially settles
  assert.equal(manager.getSource()?.sourceId, embedSource.sourceId, '§3a the mounted embed survives a failing background P2');
  assert.equal(manager.getState().resolutionState, 'ready', '§3b no error surfaces from the background P2');
}

// ─── §4: a resolver without the phase extension (old contract) still works ─

{
  const legacySource = makeSource({ sourceId: 'legacy-eee' });
  const manager = new PlaybackManager({
    fetcher: async (_input, init) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as Record<string, unknown>;
      // An OLD deployed resolver ignores `phase` and always answers the full shape.
      return new Response(JSON.stringify({ ok: true, source: legacySource }), { status: 200, headers: { 'content-type': 'application/json' } }) as unknown as Response;
    },
  });
  await manager.loadSource(makeResolverRequest('legacy-eee'), 0, true);
  assert.equal(manager.getSource()?.sourceId, legacySource.sourceId, '§4a an old resolver response (no phase field) still mounts');
}

console.log('Embed-first resolve tests passed: instant P1 mount, pending fall-through, silent P2 merge, cache-hit switch, old-contract compatibility.');
