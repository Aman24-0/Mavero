import { RATE_LIMITED_ERROR_CODE, RATE_LIMITED_MESSAGE, checkRateLimit, clientIdentity } from '$lib/server/http/rate-limit';
import { readJsonBody } from '$lib/server/http/body';
import { json } from '@sveltejs/kit';
import { resolveDiscoverVibe } from '$lib/server/content/discover-vibe-llm';
import type { RequestHandler } from './$types';

// MAVERO — Discover redesign P3: the AI VIBE endpoint (POST).
//
//   POST /api/discover/vibe   body: { phrase: string }
//
// Turns a natural-language phrase into the SAME DiscoverFilterState
// the filter bar uses (the client serialises it into the SAME URL
// state via serializeDiscoverFilterParams). NEVER a 500:
//
//   1. validate the phrase — 2..160 chars, trimmed, control chars
//      stripped (a 400 is the ONLY non-200 the endpoint answers with,
//      besides the shared limiter's 429);
//   2. rate-limit per identity with the SAME limiter the explorer/
//      filter endpoints use (contentBrowse);
//   3. resolveDiscoverVibe: cache (Upstash + memory) → OpenRouter LLM
//      (server-only; OPENROUTER_API_KEY never reaches the client) →
//      the shared offline parser → an honest empty result. Any LLM
//      failure (missing key / 429 / timeout / bad JSON) degrades
//      silently to the parser.
//
// Response: { ok: true, filter, understood: VibeToken[], unmatched,
//             source: 'llm' | 'parser' | 'cache' }
// No CDN cache header — POST bodies are not cache keys; the Upstash +
// in-memory cache inside the resolver is the cache layer.

const PHRASE_MIN_LENGTH = 2;
const PHRASE_MAX_LENGTH = 160;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export const POST: RequestHandler = async ({ request, locals }) => {
  const rateVerdict = checkRateLimit('contentBrowse', clientIdentity(request.headers, locals.user?.id));
  if (!rateVerdict.allowed) {
    return json({ ok: false, error: { code: RATE_LIMITED_ERROR_CODE, message: RATE_LIMITED_MESSAGE } }, { status: 429, headers: { 'retry-after': String(rateVerdict.retryAfterSeconds) } });
  }

  const body = await readJsonBody<{ phrase?: unknown }>(request, 4 * 1024);
  if (!body.ok) {
    return json({ ok: false, error: { code: 'INVALID_PHRASE', message: body.message } }, { status: body.status });
  }
  const rawPhrase = typeof body.value.phrase === 'string' ? body.value.phrase : '';
  const phrase = rawPhrase.replace(CONTROL_CHARS, ' ').trim();
  if (phrase.length < PHRASE_MIN_LENGTH || phrase.length > PHRASE_MAX_LENGTH) {
    return json({ ok: false, error: { code: 'INVALID_PHRASE', message: `The phrase must be ${PHRASE_MIN_LENGTH}-${PHRASE_MAX_LENGTH} characters.` } }, { status: 400 });
  }

  try {
    const result = await resolveDiscoverVibe(phrase);
    return json({ ok: true, filter: result.filter, understood: result.understood, unmatched: result.unmatched, source: result.source });
  } catch (error) {
    // resolveDiscoverVibe never throws by contract — this is the last
    // belt: degrade to a plain empty result instead of a 500.
    console.error('discover/vibe: unexpected resolver failure', error);
    return json({ ok: true, filter: null, understood: [], unmatched: phrase, source: 'parser' });
  }
};
