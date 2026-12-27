<script lang="ts">
  // ============================================================
  // Discover redesign P3 — the AI VIBE BOX (FINAL POLISH A1: a COMPACT
  // one-line box at the top of the Discover body, above the mood chips).
  //
  // No eyebrow, no heading — just the input (placeholder "What do you
  // feel like watching?") + [AI Ask] on one row. The 5 example chips are
  // HIDDEN by default and appear only while the input is focused (CSS
  // :focus-within) — they hide again on blur; after a successful ask
  // the "I understood" row replaces them. The compact card uses the
  // app's white accent tokens (no amber).
  //
  // One-line phrase + [AI Ask] → POST /api/discover/vibe → the returned
  // DiscoverFilterState is applied through the SAME URL state as the
  // filter (the results grid renders with the phrase as its header).
  //
  // After a parse: the "I understood" row — one chip per understood
  // token (`Thriller ✕` `Slasher ✕` `≤ 120 min ✕`); removing a chip
  // edits the filter EXACTLY like the normal filter chips (the token's
  // remove dimension goes through removeDiscoverFilterChip in the
  // page). Mood/collection tokens have no remove dimension — removing
  // them resets the whole vibe (the same contract as tapping the mood
  // chip again). The box keeps the phrase.
  //
  // Nothing understood → a calm inline note + a button that opens the
  // filter sheet. Errors/timeouts fall back SILENTLY to the offline
  // parser (parseDiscoverVibe runs in the browser as the last resort —
  // the feature works with the API down and the key unset).
  // Pure presentation + one fetch: the state lives in the page URL;
  // every decision is delegated upward.
  // ============================================================
  import { LoaderCircle, Sparkles, X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import { discoverVibeHasSemanticDimension, parseDiscoverVibe, type VibeToken } from '$lib/shared/discover-vibe';
  import type { DiscoverFilterState } from '$lib/shared/discover-taxonomy';

  let {
    session = null,
    onApply = () => {},
    onRemoveToken = () => {},
    onOpenFilters = () => {}
  }: {
    /** The applied vibe (phrase + understood tokens) — null when no
     *  vibe is active (or a manual edit ended it). */
    session?: { phrase: string; tokens: VibeToken[] } | null;
    /** A successful parse — the page serialises the state into the
     *  SAME URL state and stores the session. */
    onApply?: (filter: DiscoverFilterState, phrase: string, tokens: VibeToken[]) => void;
    /** The ✕ on an understood chip — the page edits the filter. */
    onRemoveToken?: (token: VibeToken) => void;
    /** The "open filters" escape hatch on an empty parse. */
    onOpenFilters?: () => void;
  } = $props();

  const EXAMPLES: readonly string[] = [
    'dark thriller under 2 hours',
    'feel-good 90s comedy',
    'anime with a great villain',
    'slow-burn horror',
    'heist, but funny'
  ];

  let draft = $state('');
  let loading = $state(false);
  let emptyNote = $state(false);

  /** Client-side last resort: the SAME offline parser the server
   *  falls back to — the box never blocks on a dead API. */
  function offlineResult(phrase: string): { filter: DiscoverFilterState; understood: VibeToken[] } | null {
    try {
      const parsed = parseDiscoverVibe(phrase);
      return { filter: parsed.filter, understood: parsed.understood };
    } catch {
      return null;
    }
  }

  async function ask(phraseInput?: string) {
    const phrase = (phraseInput ?? draft).trim();
    if (loading || phrase.length < 2) return;
    haptic();
    loading = true;
    emptyNote = false;
    try {
      let filter: DiscoverFilterState | null = null;
      let tokens: VibeToken[] = [];
      try {
        const response = await fetch('/api/discover/vibe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ phrase })
        });
        if (response.ok) {
          const payload = (await response.json().catch(() => null)) as
            | { ok?: boolean; filter?: DiscoverFilterState | null; understood?: VibeToken[] }
            | null;
          if (payload?.ok && payload.filter && Array.isArray(payload.understood)) {
            filter = payload.filter;
            tokens = payload.understood;
          }
        }
      } catch {
        // Network/timeout — fall through to the offline parser.
      }
      if (!filter) {
        const offline = offlineResult(phrase);
        if (!offline) return;
        filter = offline.filter;
        tokens = offline.understood;
      }
      // OWNER FEEDBACK 2e — the honest NOT-UNDERSTOOD guard (applies to
      // BOTH paths): a filter carrying only the type ("movies" →
      // 20,001 titles) is not an understanding. Same rule the server
      // enforces; this covers the offline-fallback path.
      if (tokens.length === 0 || !discoverVibeHasSemanticDimension(filter)) {
        // Nothing understood — calm note + the filter-sheet escape.
        emptyNote = true;
        return;
      }
      onApply(filter, phrase, tokens);
    } finally {
      loading = false;
    }
  }

  function useExample(example: string) {
    draft = example;
    void ask(example);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    void ask();
  }

  function removeToken(token: VibeToken) {
    haptic();
    onRemoveToken(token);
  }
</script>

<section class="dvb" aria-label="AI vibe search">
  <!-- FINAL POLISH A1 — compact one-line box: input + [AI Ask], no
       eyebrow/heading. The example chips live in the DOM only while no
       session is active and are revealed by :focus-within alone. -->
  <form class="dvb-form" onsubmit={submit}>
    <input
      class="dvb-input"
      type="text"
      bind:value={draft}
      maxlength={160}
      placeholder="What do you feel like watching?"
      aria-label="Describe what you feel like watching"
      enterkeyhint="search"
    />
    <!-- OWNER FEEDBACK — the button reads as an AI search: "AI Ask"
         with a small sparkle. Same size/layout as before. -->
    <button class="dvb-ask" type="submit" disabled={loading || draft.trim().length < 2} aria-label="AI Ask">
      {#if loading}
        <LoaderCircle size={14} class="dvb-spin" aria-hidden="true" />
      {:else}
        <Sparkles size={13} aria-hidden="true" /> AI Ask
      {/if}
    </button>
  </form>

  {#if session}
    <!-- The "I understood" row: one removable chip per understood
         token. Removing edits the filter like the normal chips. -->
    <div class="dvb-understood">
      <span class="dvb-understood-label">I understood</span>
      <div class="dvb-token-row">
        {#each session.tokens as token (token.kind + ':' + token.label)}
          <button class="dvb-token" type="button" onclick={() => removeToken(token)} aria-label={`Remove ${token.label}`}>
            <span>{token.label}</span>
            <X size={11} aria-hidden="true" />
          </button>
        {/each}
      </div>
    </div>
  {:else}
    <div class="dvb-examples">
      {#each EXAMPLES as example (example)}
        <button class="dvb-example" type="button" onclick={() => useExample(example)}>{example}</button>
      {/each}
    </div>
  {/if}

  {#if emptyNote && !session}
    <div class="dvb-empty" role="status">
      <span>Couldn't read that — try a filter.</span>
      <button class="dvb-empty-btn" type="button" onclick={() => { haptic(); onOpenFilters(); }}>Open filters</button>
    </div>
  {/if}
</section>

<style>
  /* FINAL POLISH A1 + B — the compact one-line card: the padding and
     radius shrink to match the input row, and the accent is the app's
     white primary (never amber). The example chips are hidden until
     the box gains focus (:focus-within) and hide again on blur. */
  .dvb {
    margin: 0 var(--d-gutter, clamp(16px, 5vw, 48px)) 10px;
    padding: 8px 10px;
    border: 1px solid var(--color-primary-border);
    border-radius: 12px;
    background: var(--color-primary-soft);
  }
  .dvb-form { display: flex; gap: 8px; min-width: 0; }
  .dvb-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 34px;
    padding: 0 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 10px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 0.78rem;
  }
  .dvb-input::placeholder { color: var(--color-text-deep); }
  .dvb-input:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .dvb-ask {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 16px;
    border: 1px solid var(--color-primary);
    border-radius: 10px;
    background: var(--color-primary);
    color: #050708;
    font-size: 0.74rem;
    font-weight: 800;
    cursor: pointer;
    transition: filter var(--motion-fast) var(--ease-out), opacity var(--motion-fast) var(--ease-out);
  }
  .dvb-ask:hover { filter: brightness(1.06); }
  .dvb-ask:disabled { opacity: 0.55; cursor: default; }
  .dvb-spin { animation: dvb-rotate 0.9s linear infinite; }
  @keyframes dvb-rotate { to { transform: rotate(360deg); } }
  /* A1 — example chips: hidden by default, revealed ONLY while the
     box holds focus (:focus-within); blur hides them again; a
     successful ask swaps them for the "I understood" row. */
  .dvb-examples {
    display: none;
    flex-wrap: wrap; gap: 6px;
    margin-top: 8px;
  }
  .dvb:focus-within .dvb-examples { display: flex; }
  .dvb-example {
    padding: 5px 10px;
    border: 1px solid var(--color-border);
    border-radius: 999px;
    background: transparent;
    color: var(--color-text-muted);
    font-size: 0.68rem;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }
  .dvb-example:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  .dvb-understood {
    display: flex; align-items: baseline; gap: 8px;
    margin-top: 9px;
    min-width: 0;
  }
  .dvb-understood-label {
    flex: 0 0 auto;
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--color-text-muted);
  }
  .dvb-token-row { display: flex; flex-wrap: wrap; gap: 6px; min-width: 0; }
  .dvb-token {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 4px 9px;
    border: 1px solid var(--color-primary-border);
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
    color: var(--color-text);
    font-size: 0.68rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .dvb-token:hover { border-color: var(--color-primary); }
  .dvb-empty {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    margin-top: 8px;
    font-size: 0.72rem;
    color: var(--color-text-muted);
  }
  .dvb-empty-btn {
    padding: 6px 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 10px;
    background: transparent;
    color: var(--color-text);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .dvb-empty-btn:hover { border-color: var(--color-primary-border); color: var(--color-text); }
  @media (prefers-reduced-motion: reduce) {
    .dvb-spin { animation: none; }
    .dvb-ask, .dvb-example { transition: none; }
  }
</style>
