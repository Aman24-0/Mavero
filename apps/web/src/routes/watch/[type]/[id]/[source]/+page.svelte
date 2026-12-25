<script lang="ts">
  /**
   * FORCED-SOURCE watch page: /watch/[type]/[id]/[source]
   *
   * Renders the SAME component as the base watch route — one player
   * implementation, all URL shapes. The shared server loader resolved the
   * trailing source code into `data.preferredSource` (or null for an
   * unknown/absent code); the player uses it only for the INITIAL source
   * selection. Season/episode (when present as query params) are read
   * reactively by the shared component exactly like the base route.
   */
  import WatchPage from '../+page.svelte';
  import type { PageData } from './$types';

  export let data: PageData;
</script>

<WatchPage {data} />
