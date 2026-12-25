<script lang="ts">
  /**
   * FORCED-SOURCE canonical watch page: /watch/[type]/[id]/[season]/[episode]/[source]
   *
   * Renders the SAME component as the canonical episode route — one player
   * implementation, all URL shapes. The shared server loader resolved the
   * trailing source code into `data.preferredSource` (or null for an
   * unknown/absent code); the player uses it only for the INITIAL source
   * selection. Season/episode are read reactively from `page.params` by the
   * shared component exactly like the plain [season]/[episode] route.
   */
  import WatchPage from '../../../+page.svelte';
  import type { PageData } from './$types';

  export let data: PageData;
</script>

<WatchPage {data} />
