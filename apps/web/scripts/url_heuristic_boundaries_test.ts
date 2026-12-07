/**
 * URL-sniffing heuristic BOUNDARY pin (repository-cleanup plan §5 group 3-F).
 *
 * Phase 2 (2026-12-08, large-removal): the CloudStream Extension feature was
 * deleted. The cloudstream normalize/links module is gone. The cloudstream-
 * specific checks were removed; the stremio + fourk boundary checks survive
 * (those modules still exist). The original pin documented that the three
 * sniffing pipelines had deliberately different vocabularies; with cloudstream
 * gone, the remaining stremio vs fourk divergence is still pinned.
 *
 * Deterministic: pure-function imports only.
 */

import assert from 'node:assert/strict';

import { detectContainer as stremioContainer, detectAudioLanguages as stremioLanguages, extractQuality as stremioQuality } from '$lib/server/streaming/stremio/stream-normalize';
import { extractQuality as fourkQuality } from '$lib/server/downloader/fourk-service';

let checks = 0;
function ok(condition: boolean, label: string) {
  assert.ok(condition, label);
  checks += 1;
}

// --- container taxonomy (stremio only — cloudstream removed in Phase 2) -------

ok(stremioContainer('movie.ts', 'https://host/movie.ts') === 'TS', "3-F: stremio displays .ts → 'TS' (extension-map taxonomy)");
ok(stremioContainer('movie.m4v', 'https://host/movie.m4v') === 'M4V', "3-F: stremio keeps .m4v distinct → 'M4V'");
ok(stremioContainer('movie.mkv', 'https://host/movie.mkv') === 'MKV', "3-F: .mkv → 'MKV'");

// --- audio-language lexicon (stremio only) -----------------------------------

ok(stremioLanguages(['eng dub movie']) === undefined, "3-F: stremio lexicon is full-words-only — 'eng' matches NOTHING");
ok((stremioLanguages(['hindi tamil telugu movie']) ?? []).length === 2, '3-F: stremio is CAPPED at 2 (MAX_AUDIO_LANGUAGES)');

// --- quality return-type divergence (stremio vs fourk) ------------------------

ok(fourkQuality('Movie [4K] [16.62 GB]') === '2160p', "3-F: fourk extractQuality returns a plain STRING ('2160p' from 4K)");
ok(stremioQuality('Movie 4K', undefined, undefined).label === '2160p' && stremioQuality('Movie 4K', undefined, undefined).height === 2160,
  '3-F: stremio extractQuality returns the TYPED {label, height} shape');
ok(stremioQuality('no quality here', undefined, undefined).label === 'Auto' && fourkQuality('no quality here') === undefined,
  "3-F: no-quality fallbacks differ ('Auto' label vs undefined) — not mergeable");

console.log(`ok - url_heuristic_boundaries: ${checks} checks passed (stremio/fourk sniffing contracts stay separate by design)`);
if (checks !== 8) {
  throw new Error(`expected 8 checks, saw ${checks}`);
}
