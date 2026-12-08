<script lang="ts">
  /**
   * Overview — redesign v2.
   * Exactly 2 stat cards: Embed sources + DirectStream sources.
   * Compact integrations grid.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const downloaderCount = $derived(data.downloadersOverview?.providerCount ?? 0);
  const addonCount = $derived(data.addonsOverview?.addonCount ?? 0);
  const livetvCount = $derived(data.livetvOverview?.sources?.enabled ?? 0);
</script>

<svelte:head><title>Overview — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="overview">
  <!-- 2 stat cards -->
  <div class="mav-stats">
    <div class="mav-stat">
      <span class="mav-stat-ic">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 7h16M4 12h16M4 17h10"/>
        </svg>
      </span>
      <div>
        <div class="mav-stat-num">{data.embedSourceCount}</div>
        <div class="mav-stat-lbl">Embed sources</div>
        <div class="mav-stat-hint">CinemaOS · VidRift · VidStuck …</div>
      </div>
    </div>
    <div class="mav-stat">
      <span class="mav-stat-ic">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m10 9 5 3-5 3z"/>
        </svg>
      </span>
      <div>
        <div class="mav-stat-num">{data.directStreamCount}</div>
        <div class="mav-stat-lbl">DirectStream sources</div>
        <div class="mav-stat-hint">{data.adapterCount} adapters · {data.scraperCount} Nxsha scrapers</div>
      </div>
    </div>
  </div>

  <!-- Compact integrations grid -->
  <div class="mav-card">
    <div class="mav-card-h"><h2>Integrations</h2><span class="mav-sub">compact</span></div>
    <div class="mav-int-grid">
      <div class="mav-int">
        <span class="mav-int-ic">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="6" width="18" height="12" rx="2.4"/><path d="M8 21h8"/>
          </svg>
        </span>
        <div><div class="mav-int-n">{livetvCount}</div><div class="mav-int-l">Live TV</div></div>
      </div>
      <div class="mav-int">
        <span class="mav-int-ic">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 4v10m0 0 4-4m-4 4-4-4M5 19h14"/>
          </svg>
        </span>
        <div><div class="mav-int-n">{downloaderCount}</div><div class="mav-int-l">Downloaders</div></div>
      </div>
      <div class="mav-int">
        <span class="mav-int-ic">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 4h4v3a2 2 0 1 0 0 4v3H8v-3a2 2 0 1 0 0-4V4h2z"/>
          </svg>
        </span>
        <div><div class="mav-int-n">{addonCount}</div><div class="mav-int-l">Add-ons</div></div>
      </div>
    </div>
  </div>
</AdminAppShell>

<style>
  .mav-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .mav-stat {
    background: linear-gradient(180deg, var(--a2-surface-2), var(--a2-bg-2));
    border: 1px solid var(--a2-border);
    border-radius: 14px;
    padding: 16px;
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }
  .mav-stat-ic {
    width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; flex: 0 0 auto;
    background: var(--a2-amber-soft); color: var(--a2-amber);
  }
  .mav-stat-num { font-family: var(--a2-font-mono); font-size: 24px; font-weight: 600; letter-spacing: -0.03em; line-height: 1; color: var(--a2-text); }
  .mav-stat-lbl { font-family: var(--a2-font-mono); font-size: 9px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--a2-text-dim); margin-top: 6px; }
  .mav-stat-hint { font-size: 11px; color: var(--a2-text-muted); margin-top: 5px; }

  .mav-card { background: linear-gradient(180deg, var(--a2-surface-1), var(--a2-bg-2)); border: 1px solid var(--a2-border); border-radius: 16px; padding: 16px; }
  .mav-card-h { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .mav-card-h h2 { font-size: 14px; font-weight: 600; margin: 0; color: var(--a2-text); }
  .mav-sub { font-size: 11.5px; color: var(--a2-text-dim); }

  .mav-int-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
  .mav-int {
    display: flex; align-items: center; gap: 10px; padding: 11px 12px; border-radius: 11px;
    background: var(--a2-surface-1); border: 1px solid var(--a2-border);
  }
  .mav-int-ic {
    width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; flex: 0 0 auto;
    background: var(--a2-surface-3); color: var(--a2-text-muted);
  }
  .mav-int-n { font-family: var(--a2-font-mono); font-size: 15px; font-weight: 600; line-height: 1; color: var(--a2-text); }
  .mav-int-l { font-size: 10.5px; color: var(--a2-text-dim); margin-top: 3px; letter-spacing: 0.02em; }

  @media (max-width: 640px) {
    .mav-stat { padding: 14px; }
    .mav-stat-num { font-size: 20px; }
  }
</style>
