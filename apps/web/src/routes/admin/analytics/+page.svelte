<script lang="ts">
  /**
   * Admin — Analytics picker (compact sheet, 2026-12-01).
   *
   * Deliberately NOT a full page: the Analytics tab opens a small sheet that
   * lists the three providers with a one-line subheading each. Tapping a row
   * opens that provider's dashboard in a new tab.
   */
  import { BarChart3, Activity, MousePointerClick, ArrowUpRight } from 'lucide-svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const ICONS = { umami: BarChart3, posthog: Activity, clarity: MousePointerClick } as const;
</script>

<svelte:head><title>Analytics · Mavero Admin</title></svelte:head>

<div class="sheet-wrap">
  <section class="sheet" role="dialog" aria-label="Analytics">
    <header class="sheet-head">
      <h2>Analytics</h2>
      <p>Choose a provider</p>
    </header>

    <ul class="sheet-list">
      {#each data.tools as tool (tool.id)}
        {@const Icon = ICONS[tool.id as keyof typeof ICONS] ?? BarChart3}
        <li>
          {#if tool.configured}
            <a class="row" href={tool.href} target="_blank" rel="noopener noreferrer">
              <span class="row-icon"><Icon size={16} /></span>
              <span class="row-copy">
                <span class="row-name">{tool.name}</span>
                <span class="row-sub">{tool.blurb}</span>
              </span>
              <ArrowUpRight size={15} class="row-arrow" />
            </a>
          {:else}
            <div class="row row-off" aria-disabled="true">
              <span class="row-icon"><Icon size={16} /></span>
              <span class="row-copy">
                <span class="row-name">{tool.name}</span>
                <span class="row-sub">Not configured — add the env var</span>
              </span>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
</div>

<style>
  .sheet-wrap { display: flex; justify-content: center; padding: 18px 0 40px; }
  .sheet {
    width: 100%; max-width: 460px; overflow: hidden;
    border: 1px solid rgba(255, 255, 255, .12); border-radius: 16px;
    background: rgba(18, 18, 20, .92);
    box-shadow: 0 18px 48px rgba(0, 0, 0, .5);
  }
  .sheet-head { padding: 14px 16px 10px; border-bottom: 1px solid rgba(255, 255, 255, .08); }
  .sheet-head h2 { margin: 0; font-size: .95rem; font-weight: 750; }
  .sheet-head p { margin: 2px 0 0; color: #8b8b8b; font-size: .64rem; }

  .sheet-list { display: grid; gap: 2px; margin: 0; padding: 6px; list-style: none; }

  .row {
    display: flex; align-items: center; gap: 12px; padding: 11px 12px; border-radius: 11px;
    color: inherit; text-decoration: none; transition: background 140ms ease;
  }
  .row:hover { background: rgba(255, 255, 255, .05); }
  .row-off { opacity: .5; }
  .row-off:hover { background: transparent; }

  .row-icon { display: grid; place-items: center; width: 32px; height: 32px; flex: 0 0 32px; border-radius: 9px; background: rgba(34, 211, 238, .12); color: #22d3ee; }
  .row-copy { display: grid; gap: 2px; min-width: 0; }
  .row-name { font-size: .8rem; font-weight: 700; }
  .row-sub { color: #8b8b8b; font-size: .62rem; line-height: 1.4; }
  :global(.row-arrow) { margin-left: auto; opacity: .55; flex: 0 0 auto; }
</style>
