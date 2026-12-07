<script lang="ts">
  /**
   * Missing Media admin page.
   *
   * Phase 3 (2026-12-08, large-removal): the hosting layer (Abyss/Vidara +
   * DemandService + media_availability_requests + media_items tables) was
   * deleted. This page is RETAINED for future use — its route, shell, and
   * nav entry stay. With no data source left, it renders a clean empty state.
   *
   * If a future demand-tracking surface is re-introduced, wire the server
   * loader to the new data source and flip `dataSource` off `'none'`.
   */
  import AdminAppShell from '$lib/components/admin2/AdminAppShell.svelte';
  import AdminPage from '$lib/components/admin2/AdminPage.svelte';
  import { AlertCircle } from 'lucide-svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<svelte:head><title>Missing Media — Mavero Admin</title><meta name="robots" content="noindex,nofollow" /></svelte:head>

<AdminAppShell active="missing-media">
  <AdminPage
    eyebrow="Content"
    title="Missing Media"
    accent="amber"
  >
    <div class="a2-empty-state">
      <AlertCircle size={32} />
      <h3>No missing-media data source</h3>
      <p>
        The demand-tracking data source (media_availability_requests) was removed
        in the large-removal phase. This page is retained for future use — its
        route, nav entry, and shell stay. When a new demand-tracking surface is
        introduced, wire the server loader to it and this page will render the
        list again.
      </p>
    </div>
  </AdminPage>
</AdminAppShell>

<style>
  .a2-empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--a2-space-3);
    padding: var(--a2-space-8);
    text-align: center;
    color: var(--a2-text-muted);
  }
  .a2-empty-state h3 {
    margin: 0;
    font-size: var(--a2-text-base);
    color: var(--a2-text);
  }
  .a2-empty-state p {
    margin: 0;
    font-size: var(--a2-text-sm);
    max-width: 480px;
    line-height: 1.5;
  }
</style>
