<script lang="ts">
  // ============================================================
  // Discover redesign P3 — the AI VIBE BOX (the amber card at the top
  // of the Discover body, ABOVE the mood chips; the mockup's "AI PICK ·
  // natural language" card).
  //
  // One-line phrase + [Ask] → POST /api/discover/vibe → the returned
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
  import { LoaderCircle, X } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import { parseDiscoverVibe, type VibeToken } from '$lib/shared/discover-vibe';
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
      if (tokens.length === 0) {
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
  <div class="dvb-eyebrow">AI PICK · natural language</div>
  <h2 class="dvb-title">What do you feel like watching?</h2>
  <form class="dvb-form" onsubmit={submit}>
    <input
      class="dvb-input"
      type="text"
      bind:value={draft}
      maxlength={160}
      placeholder={'"dark thriller under 2 hours"'}
      aria-label="Describe what you feel like watching"
      enterkeyhint="search"
    />
    <button class="dvb-ask" type="submit" disabled={loading || draft.trim().length < 2} aria-label="Ask">
      {#if loading}
        <LoaderCircle size={14} class="dvb-spin" aria-hidden="true" />
      {:else}
        Ask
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
  .dvb {
    margin: 0 var(--d-gutter, clamp(16px, 5vw, 48px)) 14px;
    padding: 14px 16px 13px;
    border: 1px solid rgba(245, 165, 36, 0.32);
    border-radius: 14px;
    background: rgba(245, 165, 36, 0.06);
  }
  .dvb-eyebrow {
    font-size: 0.58rem;
    font-weight: 800;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--color-warning);
  }
  .dvb-title {
    margin: 4px 0 10px;
    font-size: 1.02rem;
    font-weight: 800;
    letter-spacing: -0.01em;
    color: var(--color-text);
  }
  .dvb-form { display: flex; gap: 8px; min-width: 0; }
  .dvb-input {
    flex: 1 1 auto;
    min-width: 0;
    padding: 9px 12px;
    border: 1px solid var(--color-border-strong);
    border-radius: 10px;
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: 0.82rem;
  }
  .dvb-input::placeholder { color: var(--color-text-deep); }
  .dvb-input:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 1px; }
  .dvb-ask {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 9px 16px;
    border: 1px solid var(--color-warning);
    border-radius: 10px;
    background: rgba(245, 165, 36, 0.16);
    color: var(--color-warning);
    font-size: 0.78rem;
    font-weight: 800;
    cursor: pointer;
    transition: background var(--motion-fast) var(--ease-out), opacity var(--motion-fast) var(--ease-out);
  }
  .dvb-ask:hover { background: rgba(245, 165, 36, 0.26); }
  .dvb-ask:disabled { opacity: 0.55; cursor: default; }
  .dvb-spin { animation: dvb-rotate 0.9s linear infinite; }
  @keyframes dvb-rotate { to { transform: rotate(360deg); } }
  .dvb-examples {
    display: flex; flex-wrap: wrap; gap: 6px;
    margin-top: 10px;
  }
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
  .dvb-example:hover { border-color: var(--color-warning); color: var(--color-text); }
  .dvb-understood {
    display: flex; align-items: baseline; gap: 8px;
    margin-top: 11px;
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
    border: 1px solid rgba(245, 165, 36, 0.4);
    border-radius: 999px;
    background: rgba(245, 165, 36, 0.1);
    color: var(--color-warning);
    font-size: 0.68rem;
    font-weight: 700;
    white-space: nowrap;
    cursor: pointer;
  }
  .dvb-token:hover { border-color: var(--color-warning); }
  .dvb-empty {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    margin-top: 10px;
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
  .dvb-empty-btn:hover { border-color: var(--color-warning); color: var(--color-warning); }
  @media (prefers-reduced-motion: reduce) {
    .dvb-spin { animation: none; }
    .dvb-ask, .dvb-example { transition: none; }
  }
</style>
