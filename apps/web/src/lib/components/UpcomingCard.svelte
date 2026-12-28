<script lang="ts">
  // ============================================================
  // Upcoming upgrade — the COMPACT RAIL CARD.
  //
  // The rail-card shape of the old release-card: a vertical poster
  // card for the date rails. Content (reused from the release-card):
  // poster, title, type badge, Theatrical/OTT badges, rating, episode
  // tag, providers, genres — plus the new countdown label ("Today" /
  // "Tomorrow" / "In 4 days") and the device-local Remind me bell.
  //
  // Tap → the same detail href as today. The bell is a SIBLING button
  // overlaying the poster (never a <button> inside the <a> — invalid
  // HTML and a double-activation trap), with preventDefault +
  // stopPropagation so toggling a reminder never navigates.
  //
  // Badge accents are the app's white primary (never cyan): Theatrical
  // = solid white pill, OTT = outlined. Danger red stays error-only.
  // ============================================================
  import { Bell, Film, Star } from 'lucide-svelte';
  import { haptic } from '$lib/client/haptics';
  import { upcomingCountdownLabel, type UpcomingCardModel } from '$lib/shared/upcoming-view';

  let {
    item,
    href = null,
    reminded = false,
    todayDate,
    onToggleReminder = () => {}
  }: {
    item: UpcomingCardModel;
    /** The canonical detail href (null → the card renders without a link). */
    href?: string | null;
    /** Device-local reminder state (drives the bell). */
    reminded?: boolean;
    /** Today's UTC date — the countdown baseline. */
    todayDate: string;
    onToggleReminder?: (item: UpcomingCardModel) => void;
  } = $props();

  const countdown = $derived(upcomingCountdownLabel(item.date, todayDate));

  function typeBadge(type: UpcomingCardModel['type'], isAnime?: boolean): string {
    // Anime EPISODES carry type 'anime'; anime MOVIES keep type
    // 'movie' but carry the isAnime flag — badge them Anime too.
    if (isAnime) return 'Anime';
    return type === 'movie' ? 'Movie' : type === 'series' ? 'Series' : 'Anime';
  }

  function toggle(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    haptic('success');
    onToggleReminder(item);
  }
</script>

<div class="ucard">
  <a
    class="ucard-link"
    href={href}
    {...href === null ? { 'aria-disabled': 'true' } : {}}
    aria-label={`${item.title}${countdown ? ` — ${countdown}` : ''}`}
  >
    <div class="ucard-poster">
      {#if item.poster}
        <img src={item.poster} alt={item.title} loading="lazy" decoding="async" width="150" height="225" />
      {:else}
        <div class="ucard-poster-fallback"><Film size={22} /></div>
      {/if}
      <span class="ucard-type">{typeBadge(item.type, item.isAnime)}</span>
      {#if countdown}
        <span class="ucard-countdown">{countdown}</span>
      {/if}
    </div>
    <div class="ucard-body">
      <h3 class="ucard-title">{item.title}</h3>
      <div class="ucard-meta">
        {#if item.type === 'movie' && item.releaseKinds?.length}
          {#each item.releaseKinds as kind (kind)}
            <span class="ucard-kind" class:solid={kind === 'theatrical'}>{kind === 'theatrical' ? 'Theatrical' : 'OTT'}</span>
          {/each}
        {/if}
        {#if item.type === 'series' && item.season !== undefined && item.episode !== undefined}
          <span class="ucard-ep">S{String(item.season).padStart(2, '0')} · E{String(item.episode).padStart(2, '0')}</span>
        {:else if item.type === 'anime' && item.episode !== undefined}
          <span class="ucard-ep">Episode {item.episode}</span>
        {/if}
        {#if item.rating && item.rating > 0}
          <span class="ucard-rating"><Star size={9} fill="currentColor" strokeWidth={0} /> {item.rating.toFixed(1)}</span>
        {/if}
      </div>
      {#if item.episodeTitle}
        <div class="ucard-episode-title">{item.episodeTitle}</div>
      {/if}
      {#if item.providers?.length}
        <div class="ucard-providers" aria-label="Streaming providers">
          {#each item.providers.slice(0, 2) as provider (provider.id)}
            <span class="ucard-provider" title={provider.name}>
              <img src={provider.logo} alt={provider.name} loading="lazy" width="18" height="18" />
              <span class="ucard-provider-name">{provider.name}</span>
            </span>
          {/each}
          {#if item.providers.length > 2}
            <span class="ucard-provider-more">+{item.providers.length - 2}</span>
          {/if}
        </div>
      {/if}
      {#if item.genres?.length}
        <div class="ucard-genres">{item.genres.join(' · ')}</div>
      {/if}
    </div>
  </a>
  <button
    type="button"
    class="ucard-bell"
    class:on={reminded}
    aria-pressed={reminded}
    aria-label={reminded ? `Reminder set for ${item.title}` : `Remind me about ${item.title}`}
    onclick={toggle}
  >
    <Bell size={14} strokeWidth={reminded ? 2.4 : 1.9} />
  </button>
</div>

<style>
  .ucard {
    position: relative;
    flex: 0 0 auto;
    width: clamp(148px, 42vw, 200px);
  }
  .ucard-link {
    display: flex; flex-direction: column;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    height: 100%;
    transition: border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }
  .ucard-link:hover { border-color: var(--color-primary-border); background: var(--color-primary-soft); box-shadow: var(--glow-primary); }
  .ucard-link:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .ucard-poster {
    position: relative;
    aspect-ratio: 2 / 3;
    width: 100%;
    overflow: hidden;
    background: var(--color-surface-elevated);
    border-bottom: 1px solid var(--color-border);
  }
  .ucard-poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .ucard-poster-fallback { display: grid; place-items: center; width: 100%; height: 100%; color: var(--color-text-deep); }
  .ucard-type {
    position: absolute; top: 6px; left: 6px;
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(5, 7, 8, 0.72); backdrop-filter: blur(6px);
    color: var(--color-text);
    font-size: 0.5rem; font-weight: 800;
    letter-spacing: 0.05em; text-transform: uppercase;
  }
  /* Countdown chip — "Today" / "Tomorrow" / "In 4 days", white accent. */
  .ucard-countdown {
    position: absolute; bottom: 6px; left: 6px;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(5, 7, 8, 0.72); backdrop-filter: blur(6px);
    border: 1px solid var(--color-primary-border);
    color: var(--color-primary);
    font-size: 0.56rem; font-weight: 800;
    letter-spacing: 0.04em;
  }
  /* Remind-me bell — a SIBLING overlay (never inside the anchor). */
  .ucard-bell {
    position: absolute; top: 6px; right: 6px;
    display: grid; place-items: center;
    width: 28px; height: 28px;
    border-radius: 50%;
    border: 1px solid var(--color-border-strong);
    background: rgba(5, 7, 8, 0.72); backdrop-filter: blur(6px);
    color: var(--color-text-muted);
    cursor: pointer;
    transition: color var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), background var(--motion-fast) var(--ease-out);
  }
  .ucard-bell:hover { color: var(--color-text); border-color: var(--color-primary-border); }
  .ucard-bell.on {
    color: #050708;
    background: var(--color-primary);
    border-color: var(--color-primary);
  }
  .ucard-bell:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }

  .ucard-body { display: flex; flex-direction: column; gap: 5px; padding: 9px 10px 10px; flex: 1 1 auto; min-width: 0; }
  .ucard-title {
    margin: 0;
    color: var(--color-text);
    font-size: 0.78rem; font-weight: 700;
    letter-spacing: -0.005em; line-height: 1.25;
    overflow: hidden; text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2; line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .ucard-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; color: var(--color-text-muted); font-size: 0.62rem; font-weight: 600; }
  /* Theatrical = solid white pill · OTT = outlined (the §3 contract —
     both were cyan; the accent is the app's white primary now). */
  .ucard-kind {
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--color-border-strong);
    background: transparent;
    color: var(--color-text);
    font-size: 0.56rem; font-weight: 800;
    letter-spacing: 0.04em;
  }
  .ucard-kind.solid {
    background: var(--color-primary);
    border-color: var(--color-primary);
    color: #050708;
  }
  .ucard-ep {
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--color-primary-soft);
    border: 1px solid var(--color-primary-border);
    color: var(--color-primary);
    font-size: 0.56rem; font-weight: 800;
    letter-spacing: 0.03em;
  }
  .ucard-rating { display: inline-flex; align-items: center; gap: 2px; color: #ffc94d; font-size: 0.58rem; font-weight: 700; }
  .ucard-episode-title {
    color: var(--color-text-deep);
    font-size: 0.64rem; font-weight: 500; line-height: 1.35;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  /* Providers: the first 1-2 carry their NAME next to the logo; the
     rest collapse into "+N" (the §3 contract — never logo-only rows). */
  .ucard-providers { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ucard-provider { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
  .ucard-provider img {
    width: 16px; height: 16px;
    border-radius: 4px; object-fit: contain;
    border: 1px solid var(--color-border-strong);
    flex: 0 0 auto;
  }
  .ucard-provider-name {
    color: var(--color-text-muted);
    font-size: 0.58rem; font-weight: 600;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    max-width: 72px;
  }
  .ucard-provider-more { color: var(--color-text-deep); font-size: 0.56rem; font-weight: 700; flex: 0 0 auto; }
  .ucard-genres {
    color: var(--color-text-deep);
    font-size: 0.56rem; letter-spacing: 0.02em;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .ucard-link { transition: none; }
  }
</style>
