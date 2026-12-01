<script lang="ts">
  /**
   * Admin — Analytics hub. Three destination cards (Umami / PostHog / Clarity),
   * each opening its own dashboard in a new tab. Matches the admin2 surface:
   * dark glass cards, one clear action per card.
   */
  import { BarChart3, Activity, MousePointerClick, ArrowUpRight } from 'lucide-svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const ICONS = { umami: BarChart3, posthog: Activity, clarity: MousePointerClick } as const;
</script>

<svelte:head><title>Analytics · Mavero Admin</title></svelte:head>

<section class="an-page">
  <header class="an-head">
    <p class="an-eyebrow">Mavero / Control</p>
    <h1>Analytics</h1>
    <p class="an-sub">Three tools, three questions. Pick the one that answers yours.</p>
  </header>

  <div class="an-grid">
    {#each data.tools as tool (tool.id)}
      {@const Icon = ICONS[tool.id as keyof typeof ICONS] ?? BarChart3}
      {#if tool.configured}
        <a class="an-card" href={tool.href} target="_blank" rel="noopener noreferrer">
          <span class="an-icon"><Icon size={20} /></span>
          <span class="an-name">{tool.name}<ArrowUpRight size={14} class="an-arrow" /></span>
          <span class="an-blurb">{tool.blurb}</span>
          <span class="an-cta">Open dashboard</span>
        </a>
      {:else}
        <div class="an-card an-card-off" aria-disabled="true">
          <span class="an-icon"><Icon size={20} /></span>
          <span class="an-name">{tool.name}</span>
          <span class="an-blurb">{tool.blurb}</span>
          <span class="an-cta">Not configured — add the env var</span>
        </div>
      {/if}
    {/each}
  </div>
</section>

<style>
  .an-page { display: grid; gap: 22px; padding: 4px 0 32px; }
  .an-head { display: grid; gap: 6px; }
  .an-eyebrow { margin: 0; color: #22d3ee; font-size: .58rem; font-weight: 800; letter-spacing: 1.6px; text-transform: uppercase; }
  .an-head h1 { margin: 0; font-size: 1.6rem; font-weight: 800; letter-spacing: -.02em; }
  .an-sub { margin: 0; color: #8b8b8b; font-size: .72rem; }

  .an-grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }

  .an-card {
    display: grid; gap: 8px; padding: 18px; border: 1px solid rgba(255, 255, 255, .1);
    border-radius: 16px; background: rgba(20, 20, 22, .72); color: inherit; text-decoration: none;
    transition: border-color 160ms ease, transform 160ms ease, background 160ms ease;
  }
  .an-card:hover { border-color: rgba(34, 211, 238, .45); background: rgba(24, 24, 27, .9); transform: translateY(-1px); }
  .an-card-off { opacity: .55; cursor: default; }
  .an-card-off:hover { border-color: rgba(255, 255, 255, .1); background: rgba(20, 20, 22, .72); transform: none; }

  .an-icon { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; background: rgba(34, 211, 238, .12); color: #22d3ee; }
  .an-name { display: flex; align-items: center; gap: 6px; font-size: 1rem; font-weight: 750; }
  /* The arrow is a child COMPONENT, so the class is not scoped to this file. */
  :global(.an-arrow) { opacity: .6; }
  .an-blurb { color: #9a9a9a; font-size: .7rem; line-height: 1.5; }
  .an-cta { margin-top: 4px; color: #22d3ee; font-size: .66rem; font-weight: 750; letter-spacing: .3px; }
  .an-card-off .an-cta { color: #8b8b8b; }
</style>
