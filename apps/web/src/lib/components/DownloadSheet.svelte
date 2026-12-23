<script lang="ts" module>
  // Shared types re-exported from the shared downloader module so the
  // DetailPage and DownloadSheet stay aligned on the public contract.
  export type { PublicDownloadProvider } from '$lib/shared/downloader';
</script>

<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { X, ExternalLink, ChevronDown, AlertTriangle, Loader2, CalendarClock, Info, ArrowLeftRight, RotateCw } from 'lucide-svelte';
  import {
    filterProvidersByMediaType,
    getDownloadUrlCandidates,
    MAVERO_DOWNLOADER_PROVIDER_ID,
    FOURK_DOWNLOADER_PROVIDER_ID,
    providerUsesExternalServers,
    type DownloadMediaType,
    type DownloadUrlCandidate,
    type PublicDownloadProvider,
  } from '$lib/shared/downloader';
  import MaveroUnifiedDownload from '$components/MaveroUnifiedDownload.svelte';
  import FourKDownload from '$components/FourKDownload.svelte';
  import JsonDownload from '$components/JsonDownload.svelte';
  import OneClickDownload from '$components/OneClickDownload.svelte';
  import DownloaderIcon from '$components/source/DownloaderIcon.svelte';

  // ----- Props -----
  // Props are explicit per the spec. The parent (DetailPage) supplies the
  // resolved provider list + the media context. The sheet itself is purely
  // presentational + owns the open/close + iframe lifecycle.
  export let open = false;
  export let title = '';
  export let providers: PublicDownloadProvider[] = [];
  // Phase E final corrective (§6): the parent passes loading/failed/retry
  // state so the sheet can render Loading / Error states internally. The
  // sheet is ALWAYS OPENABLE by the user (the parent's Download button is
  // no longer gated on provider-config completion) — when the prefetch is
  // loading/failed/empty, the sheet shows the appropriate state instead of
  // never opening.
  export let providersLoading = false;
  export let providersFailed = false;
  export let onRetryProviders: () => void = () => {};
  export let selectedProviderId: string | null = null;
  export let mediaType: DownloadMediaType = 'movie';
  export let tmdbId = '';
  // Phase 14: the canonical app content id + ORIGINAL content type
  // ('movie' | 'series' | 'anime') for the built-in Mavero Downloader panel.
  // Optional: when absent the panel falls back to the mediaType mapping
  // (tv → series) and a `${mediaType}-${tmdbId}` derived id.
  export let contentId = '';
  export let contentType: 'movie' | 'series' | 'anime' | '' = '';
  export let season: number | undefined = undefined;
  export let episode: number | undefined = undefined;
  // Optional release year, used ONLY to compute a Cineverse alternate URL
  // candidate (e.g. "dhurandhar-the-revenge-2026"). Other providers ignore
  // this prop entirely. The primary iframe URL is always the year-less
  // deterministic slug; the alternate is offered as a manual fallback.
  export let releaseYear: number | undefined = undefined;
  export let onClose: () => void = () => {};
  // MAV-23 Fix 5 — title-palette contract. The DetailPage forwards the
  // ACTIVE title's artwork-derived palette as the SAME inline --dp-*
  // custom-property string the page root uses (buildPaletteStyle output).
  // The sheet applies it on its own layer: scoped, non-global, discarded
  // with the layer on close, updated automatically on title switch.
  // Empty string (standalone entry points / no palette) keeps the exact
  // previous neutral look through the var() fallbacks below.
  export let paletteStyle: string = '';

  // ONE CLICK poster background (task 4): the sheet context ALREADY carries
  // the title's artwork — the DetailPage forwards the page's palette style
  // string, and since 2026-12-23 that string includes
  // `--dp-artwork-url: <url>` (the palette's own identity: the backdrop/
  // poster URL the palette was derived from). Parsing it here (not a new
  // fetch, not a new parent prop) lets the native One Click panel render the
  // title artwork as the sheet's background layer. Empty when there is no
  // palette / the neutral fallback → the panel keeps the plain surface
  // (graceful fallback). Other providers (iframe panels) never receive it.
  function artworkUrlFromPaletteStyle(style: string): string {
    const match = /(?:^|;)\s*--dp-artwork-url:\s*([^;]+)/.exec(style);
    return match ? match[1].trim() : '';
  }

  // ----- Internal state -----
  // The currently-selected provider (object, not just id) — recomputed when
  // the parent's id prop or the providers list changes. We track this
  // separately so the dropdown's value survives provider-list refreshes.
  let activeProvider: PublicDownloadProvider | null = null;
  let iframeUrl: string | null = null;
  let iframeLoading = true;
  let iframeError = false;
  let sheetElement: HTMLDivElement | null = null;
  let previouslyFocused: HTMLElement | null = null;
  let dropdownOpen = false;
  // 2026-12-23 PAINT-ORDER FIX — the menu is a PORTAL (a direct child of
  // .dl-layer, sibling of .dl-sheet). Its viewport-fixed position is computed
  // from the trigger's bounding rect; see positionDropdown() + the
  // .dl-dropdown-menu rule for the full stacking-context rationale.
  let dropdownTriggerEl: HTMLButtonElement | null = null;
  let dropdownMenuEl: HTMLUListElement | null = null;
  let dropdownStyle = '';
  let dropdownPositioned = false;

  // Cineverse alternate-URL state. When the active provider has a
  // year-suffixed alternate URL candidate, we surface a "Try with year"
  // affordance in the fallback bar. The user can swap the iframe src to
  // the alternate manually — we do NOT do this automatically (cross-origin
  // iframe onload cannot reliably detect a Cineverse 404).
  let urlCandidates: DownloadUrlCandidate[] = [];
  let alternateUrl: string | null = null;
  let useAlternate = false;

  // External-sub-server navigation state.
  //
  // Some providers (currently Cineverse) show multiple sub-download
  // servers inside their page (e.g. StreamHG, EarnVids, SeekStreaming).
  // Clicking a sub-server button opens the sub-server page in a SEPARATE
  // browsing context (new tab / Chrome Custom Tab / full-page navigation)
  // that escapes the Mavero iframe. This is a cross-origin browser-security
  // constraint — we cannot inspect or intercept the click inside the
  // cross-origin iframe.
  //
  // Rather than pretending the sub-server page is embedded when it is not,
  // we show a clear dismissible info banner for these providers. The
  // banner explains the behavior and reminds the user they can return to
  // this sheet to try another server. The sheet stays open.
  //
  // `externalBannerDismissed` resets whenever the active provider changes
  // (so switching to Cineverse re-shows the banner even if the user
  // previously dismissed it for a different Cineverse title).
  let externalBannerDismissed = false;

  // Body scroll lock: restored on close. We snapshot the previous overflow
  // value rather than assuming 'auto' so we don't clobber a custom scroll
  // lock set by another component (none today, but defensive).
  let previousBodyOverflow = '';

  // ----- Derived: filtered providers for the current media type -----
  // Providers that don't support the current content type are hidden from
  // the dropdown entirely (per spec).
  $: filteredProviders = filterProvidersByMediaType(providers, mediaType);

  // ----- Resolve the active provider -----
  // Priority:
  //   1. selectedProviderId prop (if it's in the filtered list)
  //   2. the isDefault provider (if present in the filtered list)
  //   3. the first provider in the filtered list
  // If none of those resolve (e.g. all providers were filtered out), the
  // sheet shows the empty state.
  function resolveActive(list: PublicDownloadProvider[]): PublicDownloadProvider | null {
    if (list.length === 0) return null;
    if (selectedProviderId) {
      const match = list.find((p) => p.id === selectedProviderId);
      if (match) return match;
    }
    const def = list.find((p) => p.isDefault);
    if (def) return def;
    return list[0];
  }

  $: activeProvider = resolveActive(filteredProviders);

  // ----- Compute URL candidates + iframe URL whenever inputs change -----
  // The PRIMARY URL is always buildDownloadUrl()'s output (year-less for
  // Cineverse, TMDB-id for everyone else). For Cineverse only, when a
  // releaseYear is supplied, an ALTERNATE year-suffixed URL is computed
  // and offered as a manual fallback (the user can swap the iframe src
  // to it via the "Try with year" button in the fallback bar).
  //
  // Phase 14: the built-in Mavero Downloader provider renders its own
  // addon-links panel INLINE (no iframe, no URL template) — candidate
  // building is skipped for it entirely.
  $: if (activeProvider && open) {
    if (activeProvider.slug === MAVERO_DOWNLOADER_PROVIDER_ID || activeProvider.slug === FOURK_DOWNLOADER_PROVIDER_ID || activeProvider.type === 'json' || activeProvider.type === 'native') {
      // Mavero Downloader (the UNIFIED panel: add-on + plugin sources in
      // one chip rail — FINAL TASK) and 4K Downloader render their own
      // inline panels (no iframe, no URL template). Generic type='json'
      // providers also NEVER build a client-side iframe URL — their API is
      // resolved server-side by /api/downloader/json and rendered inline by
      // JsonDownload. type='native' providers (One Click) render the
      // OneClickDownload panel inline (the server-side streamrip scrape —
      // an iframe would hit Cloudflare's "Verify you are human" wall).
      // The iframe URL state stays null for all four. The retired
      // 'mavero-downloader-2' slug no longer has a branch here —
      // its registry row is disabled (migration 20261004000000) and the
      // unified panel above handles all sources.
      urlCandidates = [];
      alternateUrl = null;
      useAlternate = false;
      externalBannerDismissed = false;
      iframeUrl = null;
      iframeLoading = false;
      iframeError = false;
    } else {
      urlCandidates = getDownloadUrlCandidates(activeProvider, { mediaType, tmdbId, title, season, episode, releaseYear });
      alternateUrl = urlCandidates.length > 1 ? urlCandidates[1].url : null;
      // Reset the useAlternate toggle whenever the active provider or media
      // context changes — a fresh sheet open always starts with the primary
      // URL (deterministic, no surprises).
      useAlternate = false;
      // Reset the external-server banner dismissal when the provider changes
      // — the banner is provider-specific, so a new provider re-shows it.
      externalBannerDismissed = false;
      iframeUrl = urlCandidates.length > 0 ? urlCandidates[0].url : null;
      iframeLoading = iframeUrl !== null;
      iframeError = false;
    }
  } else if (!activeProvider) {
    urlCandidates = [];
    alternateUrl = null;
    useAlternate = false;
    externalBannerDismissed = false;
    iframeUrl = null;
    iframeLoading = false;
  }

  // The currently-rendered iframe URL: primary by default, alternate when
  // the user has manually toggled to it.
  $: renderedIframeUrl = useAlternate && alternateUrl ? alternateUrl : iframeUrl;

  // Whether the active provider is known to use external sub-server
  // navigation (Cineverse today). Drives the info banner.
  $: usesExternalServers = providerUsesExternalServers(activeProvider?.slug);

  // ----- Body scroll lock + focus management -----
  function lockBodyScroll() {
    if (typeof document === 'undefined') return;
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  function restoreBodyScroll() {
    if (typeof document === 'undefined') return;
    document.body.style.overflow = previousBodyOverflow;
  }

  function focusSheet() {
    requestAnimationFrame(() => {
      sheetElement?.focus();
    });
  }

  function restoreFocus() {
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
      previouslyFocused.focus();
    }
  }

  // ----- Open/close lifecycle -----
  // We watch `open` so the parent can drive the sheet via a boolean prop
  // (matches the existing SelectionSheet pattern). On open: lock scroll +
  // capture focus + move focus into the sheet. On close: restore scroll +
  // restore focus.
  let lastOpen = false;
  $: {
    if (open && !lastOpen) {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        previouslyFocused = document.activeElement;
      }
      lockBodyScroll();
      focusSheet();
      // Phase F §5 — reset stale embedded-overlay state on OPEN too, so a
      // previous close→reopen cycle never re-renders the embedded iframe
      // overlay with a stale URL/loading/error from the prior session.
      // Defense in depth: also reset in the close branch below.
      embeddedSheetUrl = null;
      embeddedSheetLoading = false;
      embeddedSheetError = false;
    } else if (!open && lastOpen) {
      restoreBodyScroll();
      restoreFocus();
      dropdownOpen = false;
      dropdownPositioned = false;
      dropdownStyle = '';
      // Phase F §5 — reset the embedded-overlay state on CLOSE. The
      // reactive iframe block (above) handles iframe-state reset, but
      // the embedded overlay is only mutated by user-triggered
      // openEmbeddedSheet / closeEmbeddedSheet / iframe-load / iframe-error
      // handlers. Without this reset, if the user closes the sheet via
      // X or backdrop (NOT the "Back" button) while the embedded overlay
      // is visible with an error, reopening the sheet would re-render
      // the overlay on top of the freshly-mounted unified downloader panel
      // panel, showing the stale error from the prior session.
      embeddedSheetUrl = null;
      embeddedSheetLoading = false;
      embeddedSheetError = false;
    }
    lastOpen = open;
  }

  onDestroy(() => {
    // Defensive: if the component is destroyed while the sheet is open,
    // restore body scroll so the rest of the app doesn't stay locked.
    if (lastOpen) restoreBodyScroll();
  });

  // ----- Escape key handler -----
  function handleKeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (dropdownOpen) {
        closeDropdown(true);
        return;
      }
      onClose();
    }
  }

  // ----- iframe load/error -----
  // Cross-origin iframe load errors cannot always be detected reliably.
  // We provide an explicit "Open Downloader" fallback link regardless so
  // the user is never stuck on a blank sheet.
  function handleIframeLoad() {
    iframeLoading = false;
  }
  function handleIframeError() {
    iframeLoading = false;
    iframeError = true;
  }

  // ----- Phase D: embedded-sheet overlay for third-party provider/download pages -----
  // When the user clicks Download on an external/provider-page stream card inside
  // MaveroUnifiedDownload, the callback `onOpenInSheet(url)` fires. The DownloadSheet
  // sets `embeddedSheetUrl` and shows an iframe overlay that reuses the SAME
  // iframe load/error + external-open-fallback mechanism as the provider iframes.
  // No second DownloadSheet, no new iframe architecture — just a conditional
  // overlay on top of the existing body.
  let embeddedSheetUrl: string | null = null;
  let embeddedSheetLoading = false;
  let embeddedSheetError = false;

  function openEmbeddedSheet(url: string): void {
    if (!url) return;
    // SECURITY (production-hardening round): the embedded-sheet iframe
    // hosts EXTERNAL provider/download pages. Only https URLs are allowed:
    // an https document cannot frame an http page at all (mixed content is
    // blocked by the browser), so non-https input was ALREADY dead — now
    // the guard is explicit and fails closed instead of relying on the
    // mixed-content machinery. Provider-resolved hrefs are https by
    // construction; anything else (a malformed adapter payload) is
    // rejected here rather than rendered. The iframe itself carries the
    // sandbox attribute (no allow-top-navigation), so a framed provider
    // page can never navigate Mavero's tab away from the app.
    if (!/^https:/i.test(url)) return;
    embeddedSheetUrl = url;
    embeddedSheetLoading = true;
    embeddedSheetError = false;
  }
  function closeEmbeddedSheet(): void {
    embeddedSheetUrl = null;
    embeddedSheetLoading = false;
    embeddedSheetError = false;
  }
  function handleEmbeddedIframeLoad() {
    embeddedSheetLoading = false;
  }
  function handleEmbeddedIframeError() {
    embeddedSheetLoading = false;
    embeddedSheetError = true;
  }

  // ----- Provider dropdown -----
  // 2026-12-23 PAINT-ORDER FIX. The menu used to live inside .dl-header.
  // Both .dl-header and .dl-body are `position: relative; z-index: 1`
  // (pinned by the `.dl-sheet > :not(.dl-artwork):not(.dl-artwork-scrim)`
  // rule — specificity 0-3-0, which BEATS any z-index declared on
  // .dl-header itself), and .dl-body is a LATER sibling. With equal
  // stacking levels the whole body subtree paints ON TOP of the whole
  // header subtree, and no z-index on the menu (40) could escape the
  // header's stacking context. Measured with headless Chromium: the open
  // menu painted BEHIND the quality buttons and link rows, and taps on
  // menu items were intercepted by body content (the owner's phone repro).
  //
  // Fix: the menu renders as a PORTAL — a direct child of .dl-layer (the
  // sheet's top layer), `position: fixed`, coordinates measured from the
  // trigger's bounding rect. There it sits above the sheet body AND
  // outside the sheet's overflow: hidden clipping entirely.
  const DROPDOWN_EDGE = 8; // px kept clear of the viewport edges
  const DROPDOWN_GAP = 6;  // px between the trigger and the menu

  function positionDropdown(): void {
    if (!dropdownOpen) return;
    const trigger = dropdownTriggerEl;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuW = dropdownMenuEl?.offsetWidth ?? 220;
    const menuH = dropdownMenuEl?.offsetHeight ?? 0;

    // Horizontal: right-align to the trigger, clamped into the viewport.
    // On a 360px phone the clamp pulls the menu off the right edge instead
    // of overflowing (left-aligned within the 8px margins).
    let left = rect.right - menuW;
    const maxLeft = vw - DROPDOWN_EDGE - menuW;
    if (left > maxLeft) left = maxLeft;
    if (left < DROPDOWN_EDGE) left = DROPDOWN_EDGE;

    // Vertical: prefer below the trigger; flip above when the menu would
    // overflow the viewport bottom (clamped as a last resort).
    let top = rect.bottom + DROPDOWN_GAP;
    if (menuH > 0 && top + menuH > vh - DROPDOWN_EDGE) {
      const above = rect.top - DROPDOWN_GAP - menuH;
      top = above >= DROPDOWN_EDGE ? above : Math.max(DROPDOWN_EDGE, vh - DROPDOWN_EDGE - menuH);
    }

    dropdownStyle = `top: ${Math.round(top)}px; left: ${Math.round(left)}px;`;
  }

  async function openDropdown(): Promise<void> {
    dropdownOpen = true;
    dropdownPositioned = false;
    // Wait for the menu to mount so its real box is measurable, then place
    // it. It stays visibility:hidden until positioned (no first-frame jump).
    await tick();
    positionDropdown();
    dropdownPositioned = true;
    // Fonts/layout can still settle right after the first paint.
    requestAnimationFrame(positionDropdown);
  }

  function closeDropdown(refocusTrigger: boolean): void {
    if (!dropdownOpen) return;
    dropdownOpen = false;
    dropdownPositioned = false;
    if (refocusTrigger) dropdownTriggerEl?.focus();
  }

  function toggleDropdown(): void {
    if (dropdownOpen) closeDropdown(false);
    else void openDropdown();
  }

  // Keep the menu anchored while it is open: viewport resizes, device
  // rotation, and ANY scroll (capture-phase, so the body panel's scroller
  // is covered too) re-measure the trigger and re-place the menu.
  $: if (typeof window !== 'undefined') {
    if (dropdownOpen) {
      window.addEventListener('resize', positionDropdown);
      window.addEventListener('orientationchange', positionDropdown);
      window.addEventListener('scroll', positionDropdown, { capture: true, passive: true });
    } else {
      window.removeEventListener('resize', positionDropdown);
      window.removeEventListener('orientationchange', positionDropdown);
      window.removeEventListener('scroll', positionDropdown, { capture: true });
    }
  }
  function chooseProvider(provider: PublicDownloadProvider) {
    activeProvider = provider;
    selectedProviderId = provider.id;
    closeDropdown(true);
    // The reactive $: if (activeProvider && open) block above will
    // recompute urlCandidates, alternateUrl, useAlternate (reset to
    // false), and iframeUrl. We don't need to set iframeUrl manually
    // here — doing so would overwrite the candidate-aware reactive
    // assignment with the primary URL only.
    iframeLoading = true;
    iframeError = false;
  }

  // Dismiss the external-sub-server info banner. The banner re-appears
  // when the provider changes (see the reactive block above) — this
  // dismissal only hides it for the current provider session.
  function dismissExternalBanner() {
    externalBannerDismissed = true;
  }

  function handleBackdropClick() {
    onClose();
  }

  // Close the dropdown on any outside click. We listen at the window level
  // because the portal menu is positioned against the viewport, not the
  // trigger's wrapper.
  function handleWindowClick(event: MouseEvent) {
    if (!dropdownOpen) return;
    const target = event.target as HTMLElement | null;
    // The portal menu carries .dl-dropdown-menu — clicks inside it (items,
    // padding) must NOT count as "outside".
    if (target && !target.closest('.dl-dropdown') && !target.closest('.dl-dropdown-menu')) {
      closeDropdown(false);
    }
  }

  // Phase 19 (task §9): sheet header shows ONLY the content title (not "Download Mutiny").
  $: sheetTitle = title || 'Download';
  $: iframeTitle = activeProvider ? `${activeProvider.name} for ${title || 'this title'}` : 'Download';
  $: hasProviders = filteredProviders.length > 0;
  // Phase 14 → FINAL TASK: the built-in Mavero Downloader renders the
  // UNIFIED source panel INLINE — one chip rail carrying add-on sources,
  // globally ordered.
  // The separate Downloader-2 inline branch is RETIRED: the provider row
  // is disabled at the registry level and its plugin resolution lives on
  // inside this panel (the same /mavero2 backend, permanent adapters,
  // never the Builder).
  $: isMaveroDownloader = activeProvider?.slug === MAVERO_DOWNLOADER_PROVIDER_ID;
  // Phase 19: the 4K Downloader renders its panel INLINE (no iframe — JSON API).
  $: is4kDownloader = activeProvider?.slug === FOURK_DOWNLOADER_PROVIDER_ID;
  // ONE CLICK: a type='native' provider renders the OneClickDownload panel
  // INLINE (no iframe — the server-side streamrip scrape through
  // /api/downloader/oneclick; an iframe would show Cloudflare's captcha).
  // The slug special cases above are checked FIRST, so their rendering is
  // unaffected by this type dispatch.
  $: isNativeDownloader = activeProvider?.type === 'native';
  // Generic JSON downloader (type='json'): renders the JsonDownload inline
  // link list — the provider page is NEVER iframed. The two slug special
  // cases above are checked FIRST, so their rendering is unaffected.
  $: isJsonDownloader = activeProvider?.type === 'json';
  // The addon API is content-type-shaped ('movie' | 'series' | 'anime'); the
  // sheet's registry is downloader-shaped ('movie' | 'tv'). The ORIGINAL
  // content type wins when the parent supplied it (preserves 'anime');
  // otherwise tv maps to series.
  $: maveroMediaType = contentType || (mediaType === 'tv' ? 'series' : 'movie');
  $: maveroContentId = contentId || `${maveroMediaType}-${tmdbId}`;
  // ONE CLICK poster background (task 4): the artwork carried by the
  // palette context (see artworkUrlFromPaletteStyle above).
  $: artworkUrl = artworkUrlFromPaletteStyle(paletteStyle);
</script>

<svelte:window onkeydown={handleKeydown} onclick={handleWindowClick} />

{#if open}
  <div class="dl-layer" role="presentation" style={paletteStyle}>
    <button class="dl-backdrop" aria-label="Close download sheet" onclick={handleBackdropClick}></button>
    <div
      class="dl-sheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dl-sheet-title"
      tabindex="-1"
      bind:this={sheetElement}
    >
      <!-- 2026-12-23 — the title's own artwork now covers the WHOLE sheet
           (header, quality row, list, footer), not just the native panel.
           Static layers: the list scrolls over them. No poster → no layer. -->
      {#if isNativeDownloader && artworkUrl}
        <div class="dl-artwork" style="background-image: url('{artworkUrl}')" aria-hidden="true"></div>
        <div class="dl-artwork-scrim" aria-hidden="true"></div>
      {/if}
      <div class="dl-handle" aria-hidden="true"></div>

      <header class="dl-header">
        <div class="dl-header-title">
          <div class="dl-eyebrow">MAVERO / Download</div>
          <h2 id="dl-sheet-title">{sheetTitle}</h2>
        </div>

        <div class="dl-header-controls">
          {#if hasProviders}
            <div class="dl-dropdown">
              <button
                type="button"
                class="dl-dropdown-trigger"
                bind:this={dropdownTriggerEl}
                onclick={toggleDropdown}
                aria-haspopup="listbox"
                aria-expanded={dropdownOpen}
                aria-controls={dropdownOpen ? 'dl-provider-menu' : undefined}
              >
                {#if activeProvider?.icon}
                  <span class="dl-dropdown-icon"><DownloaderIcon icon={activeProvider.icon} slug={activeProvider.slug} size={14} /></span>
                {/if}
                <span class="dl-dropdown-label">{activeProvider?.name ?? 'Select'}</span>
                <ChevronDown size={14} />
              </button>
              <!-- 2026-12-23 PAINT-ORDER FIX: the menu is NOT rendered here
                   anymore. It is a PORTAL — a direct child of .dl-layer
                   (sibling of .dl-sheet, at the bottom of this file) — so it
                   paints above the sheet body instead of behind it, and
                   escapes the sheet's overflow: hidden clipping. -->
            </div>
          {/if}

          {#if renderedIframeUrl}
            <a
              class="dl-close"
              href={renderedIframeUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open downloader in a new tab"
              title="Open in new tab"
            >
              <ExternalLink size={16} />
            </a>
          {/if}

          <button type="button" class="dl-close" aria-label="Close download sheet" onclick={onClose}>
            <X size={16} />
          </button>
        </div>
      </header>

      <div class="dl-body">
        {#if providersLoading}
          <!-- Phase E final corrective (§6): Loading state. The parent's
               prefetch is in-flight. The sheet is OPENED IMMEDIATELY when
               the user clicks Download (not gated on prefetch completion),
               so this state renders while the /api/downloader/config fetch
               resolves. The user sees a clear spinner + message. -->
          <div class="dl-empty">
            <span class="dl-spin"><Loader2 size={26} /></span>
            <h3>Loading download providers…</h3>
            <p>Preparing the available downloaders for this title.</p>
          </div>
        {:else if providersFailed}
          <!-- Phase E final corrective (§6): Error state. The prefetch
               failed (network error, 503 from /api/downloader/config, etc.).
               The user can retry the prefetch directly from the sheet. -->
          <div class="dl-empty">
            <AlertTriangle size={26} />
            <h3>Downloader temporarily unavailable</h3>
            <p>Could not load the downloader registry. Please retry — if the problem persists, the service may be briefly down.</p>
            <button type="button" class="dl-open-external" onclick={onRetryProviders}>
              <RotateCw size={14} /> Retry
            </button>
          </div>
        {:else if isMaveroDownloader}
          <!-- FINAL TASK: the BUILT-IN Mavero Downloader — the UNIFIED
               source panel rendered INLINE. ONE chip rail carries add-on
               sources, globally ordered. Switching providers unmounts this
               panel (fresh state, fresh resolution on open). -->
          <div class="dl-mavero-panel">
            <MaveroUnifiedDownload
              contentId={maveroContentId}
              mediaType={maveroMediaType}
              {tmdbId}
              {season}
              {episode}
              {title}
              onOpenInSheet={openEmbeddedSheet}
            />
          </div>
        {:else if is4kDownloader}
          <!-- Phase 19: the 4K Downloader — fetches the downloads.shegu.st
               JSON API via /api/downloader/4k and renders compact result
               cards (title/format/quality/size + Download + Share). -->
          <div class="dl-mavero-panel">
            <FourKDownload
              {tmdbId}
              mediaType={maveroMediaType}
              {season}
              {episode}
              {title}
            />
          </div>
        {:else if isNativeDownloader}
          <!-- ONE CLICK (type='native'): the server-side streamrip scrape
               via /api/downloader/oneclick rendered INLINE — quality grid +
               one row per mirror with the resolve flow. No iframe (that is
               the entire point: the iframe path shows Cloudflare's
               "Verify you are human" wall and downloads stall). The sheet
               already receives season/episode from
               openEpisodeDownloadSheet() — they flow straight into the API
               call, no new entry point. -->
          <div class="dl-mavero-panel">
            <OneClickDownload
              mediaType={mediaType}
              {tmdbId}
              {season}
              {episode}
              {title}
              providerName={activeProvider?.name ?? 'One Click'}
            />
          </div>
        {:else if !hasProviders}
          <!-- Empty state: no enabled providers support this content type. -->
          <div class="dl-empty">
            <AlertTriangle size={26} />
            <h3>No downloaders available</h3>
            <p>Downloading is not configured for this content type right now. Please try again later.</p>
          </div>
        {:else if isJsonDownloader}
          <!-- Generic JSON downloader (type='json'): the provider's URL
               template is resolved SERVER-SIDE by /api/downloader/json and
               the normalized links render as a compact inline list. The
               provider page itself is NEVER iframed on this branch. -->
          <div class="dl-mavero-panel">
            <JsonDownload
              providerId={activeProvider?.id ?? ''}
              providerName={activeProvider?.name ?? ''}
              mediaType={mediaType}
              contentType={contentType}
              {tmdbId}
              {season}
              {episode}
              {title}
            />
          </div>
        {:else if iframeUrl === null}
          <!-- getDownloadUrlCandidates() returned no candidates: the active
               provider cannot produce a valid URL for this title (missing
               TMDB id, missing title for the {titleSlug} placeholder,
               unsupported media type, or a non-HTTPS template). There is NO
               resolvable URL to link to — so we do NOT show a fallback
               "Open" link here. The only recovery is to switch provider or
               close the sheet. -->
          <div class="dl-empty">
            <AlertTriangle size={26} />
            <h3>This downloader can't open this title</h3>
            <p>{activeProvider?.name} could not generate a download link for this title. Try another provider from the dropdown above.</p>
          </div>
        {:else}
          <div class="dl-frame-wrap">
            {#if iframeLoading}
              <div class="dl-loading" role="status" aria-live="polite">
                <span class="dl-spin"><Loader2 size={22} /></span>
                <span>Loading {activeProvider?.name ?? 'downloader'}{#if useAlternate} (year-suffixed){/if}…</span>
              </div>
            {/if}
            {#if iframeError}
              <div class="dl-empty">
                <AlertTriangle size={26} />
                <h3>Couldn't embed {activeProvider?.name}</h3>
                <p>This downloader may not allow embedding. You can still open it in a new tab.</p>
                <a class="dl-open-external" href={renderedIframeUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} /> Open {activeProvider?.name}
                </a>
              </div>
            {:else}
              <iframe
                class="dl-frame"
                class:hidden={iframeLoading}
                title={iframeTitle}
                src={renderedIframeUrl}
                loading="eager"
                referrerpolicy="no-referrer"
                allow="fullscreen; encrypted-media"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-presentation"
                onload={handleIframeLoad}
                onerror={handleIframeError}
              ></iframe>
            {/if}
          </div>
          <!-- External-sub-server info banner (Cineverse + any provider in
               PROVIDERS_WITH_EXTERNAL_SERVERS). This is the UX fallback
               required by the spec: we cannot keep the provider's
               sub-server click inside the iframe (cross-origin browser
               security forbids inspecting or intercepting the click), so
               we honestly explain what will happen and keep the sheet open.

               The banner is dismissible — the user can hide it after
               reading. It re-appears when the provider changes. It does
               NOT change the iframe's behavior (no sandbox, no
               interception, no fake overlay). -->
          {#if usesExternalServers && !externalBannerDismissed && !iframeError}
            <div class="dl-server-banner" role="status" aria-live="polite">
              <span class="dl-server-banner-icon"><Info size={14} /></span>
              <div class="dl-server-banner-copy">
                <strong>{activeProvider?.name} opens download servers in a separate tab.</strong>
                <span>Click a server inside the page above. If a new tab opens, that's normal — switch to it to continue your download. Return here to try another server or close this sheet.</span>
              </div>
              <button
                type="button"
                class="dl-server-banner-close"
                onclick={dismissExternalBanner}
                aria-label="Dismiss this notice"
              >
                <X size={13} />
              </button>
            </div>
          {/if}
        {/if}
      </div>

      <!-- Phase D: embedded-sheet iframe overlay for third-party provider/download
           pages. When the user clicks Download on an external/provider-page stream
           card inside MaveroUnifiedDownload, the `onOpenInSheet(url)` callback fires
           and `embeddedSheetUrl` is set. This overlay renders the provider page in
           an iframe — reusing the SAME onload/onerror + external-open-fallback
           mechanism as the provider iframes above. If the iframe is blocked by
           CSP / X-Frame-Options / browser security, the user sees the external-open
           fallback. No proxy, no CSP bypass, no scraping. The "Back" button
           returns to the downloader panel. -->
      {#if embeddedSheetUrl}
        <div class="dl-embedded-overlay">
          <div class="dl-embedded-header">
            <button type="button" class="dl-embedded-back" onclick={closeEmbeddedSheet} aria-label="Back to stream list">
              <ArrowLeftRight size={14} /> Back
            </button>
            {#if embeddedSheetLoading}
              <span class="dl-spin"><Loader2 size={14} /></span>
            {/if}
          </div>
          {#if embeddedSheetError}
            <div class="dl-empty dl-embedded-error">
              <AlertTriangle size={22} />
              <h3>Couldn't embed this page</h3>
              <p>This download page may not allow embedding. You can still open it in a new tab.</p>
              <a class="dl-open-external" href={embeddedSheetUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} /> Open in new tab
              </a>
            </div>
          {:else}
            <iframe
              class="dl-frame dl-embedded-frame"
              class:hidden={embeddedSheetLoading}
              title="Embedded download page"
              src={embeddedSheetUrl}
              loading="eager"
              referrerpolicy="no-referrer"
              allow="fullscreen; encrypted-media"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-presentation"
              onload={handleEmbeddedIframeLoad}
              onerror={handleEmbeddedIframeError}
            ></iframe>
          {/if}
        </div>
      {/if}

      {#if alternateUrl}
        <!-- Restored "Try with year" alternate-URL affordance — now a
             BOTTOM-LEFT overlay FAB. alternateUrl is produced ONLY by the
             deterministic Cineverse title-slug provider, so the {#if} gate
             alone restricts the FAB to that downloader (other providers —
             inline panels, JSON downloaders, 4K — never set it). Toggling
             swaps the iframe src between the year-less primary slug URL and
             the year-suffixed alternate; the load/error state resets so the
             spinner shows during the swap and a prior error state can never
             leave the toggle dead. -->
        <button
          type="button"
          class="dl-year-fab"
          class:dl-year-fab-lifted={usesExternalServers && !externalBannerDismissed && !iframeError}
          onclick={() => {
            useAlternate = !useAlternate;
            iframeLoading = true;
            iframeError = false;
          }}
          aria-pressed={useAlternate}
          title={useAlternate ? 'Switch back to the primary URL' : 'Try the year-suffixed URL'}
        >
          <CalendarClock size={16} />
          <span class="dl-year-fab-label">{useAlternate ? 'Use primary' : 'Try with year'}</span>
        </button>
      {/if}
    </div>

    {#if dropdownOpen && hasProviders}
      <!-- 2026-12-23 PAINT-ORDER FIX — PROVIDER DROPDOWN PORTAL.
           The menu renders as a DIRECT CHILD of .dl-layer (sibling of
           .dl-sheet), NOT inside .dl-header. Measured with headless
           Chromium: .dl-header and .dl-body both compute z-index: 1 (the
           `.dl-sheet > :not(...)` rule out-specifies any z-index on the
           header), the body is the later sibling, so the body subtree
           painted OVER the header subtree — the open menu ended up behind
           the quality buttons / link rows and its items were intercepted.
           As a top-layer child with position: fixed (coordinates from the
           trigger's rect, kept inside the viewport by positionDropdown())
           the menu paints above the entire sheet and is never clipped by
           the sheet's overflow: hidden. -->
      <ul
        id="dl-provider-menu"
        class="dl-dropdown-menu"
        role="listbox"
        aria-label="Download providers"
        style={dropdownPositioned ? dropdownStyle : `${dropdownStyle} visibility: hidden;`}
        bind:this={dropdownMenuEl}
      >
        {#each filteredProviders as provider}
          <li>
            <button
              type="button"
              role="option"
              aria-selected={provider.id === activeProvider?.id}
              class="dl-dropdown-item"
              class:active={provider.id === activeProvider?.id}
              onclick={() => chooseProvider(provider)}
            >
              {#if provider.icon}
                <span class="dl-item-icon"><DownloaderIcon icon={provider.icon} slug={provider.slug} size={14} /></span>
              {/if}
              <span class="dl-item-name">{provider.name}</span>
              {#if provider.isDefault}
                <span class="dl-item-badge">Default</span>
              {/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
{/if}

<style>
  .dl-layer {
    position: fixed;
    inset: 0;
    z-index: 95;
    display: grid;
    align-items: end;
    /* Allow pointer events through to the backdrop, but the sheet itself
       captures its own. */

    /* MAV-23 Fix 5 — title-palette adoption. The parent DetailPage passes
       the active title's palette as --dp-* custom properties on this
       layer; every surface below consumes them through the design-system
       aliases. Without a palette (standalone entry points) every fallback
       preserves the exact previous neutral styling. The override is
       scoped to THIS layer — it never reaches :root or other routes. */
    --accent: var(--dp-accent, var(--color-primary, #ffffff));
    --accent-strong: var(--dp-accent, var(--color-primary-hover, #e6e6e6));
    --accent-soft: var(--dp-accent-soft, var(--color-primary-soft, rgba(255, 255, 255, .08)));
    --accent-2: var(--dp-accent-2, var(--color-secondary, #00d9ff));
    --accent-2-soft: var(--dp-accent-2-soft, var(--color-secondary-soft, rgba(0, 217, 255, .08)));
    --glow-primary: 0 0 20px var(--dp-glow, rgba(255, 255, 255, .15));
  }
  .dl-backdrop {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgba(3, 6, 7, 0.82);
    backdrop-filter: blur(10px);
    cursor: default;
    animation: dl-fade 200ms var(--ease-out, cubic-bezier(.22, 1, .36, 1));
  }
  /* Sheet-wide artwork (native providers only). Negative inset hides the
     blur's soft edge behind the sheet's overflow:hidden. */
  .dl-artwork {
    position: absolute;
    inset: -16px;
    background-size: cover;
    background-position: center;
    filter: blur(10px);
    pointer-events: none;
    z-index: 0;
  }
  .dl-artwork-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(10, 9, 8, 0.55), rgba(10, 9, 8, 0.92) 60%);
    pointer-events: none;
    z-index: 0;
  }
  .dl-sheet > :not(.dl-artwork):not(.dl-artwork-scrim) { position: relative; z-index: 1; }
  /* 2026-12-23 (upstream attempt): ".dl-sheet > .dl-header" is (0,2,0) which
     LOSES to the blanket rule above — (0,3,0), because :not() adds its
     argument's specificity. Measured: .dl-header still computes z-index: 1,
     so this rule never takes effect (harmless dead code, kept from main).
     The provider dropdown no longer relies on any header stacking at all:
     the menu renders as a portal in .dl-layer (see .dl-dropdown-menu). */
  .dl-sheet > .dl-header { position: relative; z-index: 5; }

  .dl-sheet {
    position: relative;
    width: min(100%, 980px);
    /* ~70vh target per spec. Use min(70dvh, ...) so very small viewports
       still leave room for the device chrome. */
    height: min(70dvh, 720px);
    max-height: 90dvh;
    margin: 0 auto;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--dp-accent-border, rgba(255, 255, 255, 0.14));
    border-bottom: 0;
    border-radius: var(--radius-xl, 26px) var(--radius-xl, 26px) 0 0;
    background: var(--dp-deep, #0d0d0d);
    box-shadow: 0 -18px 80px rgba(0, 0, 0, 0.55);
    animation: dl-sheet-in 260ms var(--ease-out, cubic-bezier(.22, 1, .36, 1));
    outline: none;
  }
  .dl-handle {
    width: 38px;
    height: 4px;
    margin: 10px auto 0;
    border-radius: 99px;
    background: rgba(245, 246, 250, 0.25);
    flex: 0 0 auto;
  }
  .dl-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 18px 12px;
    /* NOTE: a z-index here is DEAD CODE. The `.dl-sheet > :not(...)` rule
       above is MORE SPECIFIC (0-3-0 vs 0-1-0) and pins every direct child
       to `position: relative; z-index: 1` — header and body sit at the SAME
       stacking level and the later body paints above the header subtree.
       The provider dropdown therefore no longer lives in the header at all:
       the menu renders as a portal in .dl-layer (see .dl-dropdown-menu). */
    border-bottom: 1px solid var(--dp-accent-border, rgba(255, 255, 255, 0.08));
    flex: 0 0 auto;
  }
  .dl-header-title { min-width: 0; flex: 1; }
  .dl-eyebrow {
    color: var(--dp-accent, #646464);
    font-family: 'Inter', ui-sans-serif, system-ui, sans-serif;
    font-size: 0.5rem;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  .dl-header h2 {
    margin: 4px 0 0;
    color: var(--color-text, #f5f5f5);
    font-size: 1rem;
    font-weight: 800;
    letter-spacing: -0.015em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dl-header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 0 auto;
  }

  /* Dropdown */
  .dl-dropdown { position: relative; }
  .dl-dropdown-trigger {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid var(--dp-accent-border, rgba(255, 255, 255, 0.14));
    border-radius: 999px;
    color: var(--color-text, #f5f5f5);
    background: var(--dp-surface, rgba(255, 255, 255, 0.06));
    font-size: 0.72rem;
    font-weight: 700;
    cursor: pointer;
    transition: background 180ms ease, border-color 180ms ease;
    max-width: 220px;
  }
  .dl-dropdown-trigger:hover { background: var(--dp-accent-soft, rgba(255, 255, 255, 0.12)); border-color: var(--dp-accent, rgba(255, 255, 255, 0.24)); }
  .dl-dropdown-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dl-dropdown-icon, .dl-item-icon {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    opacity: 0.9;
  }
  .dl-dropdown-menu {
    /* 2026-12-23 PAINT-ORDER FIX — the menu is a PORTAL: a direct child of
       .dl-layer (sibling of .dl-sheet), NOT a descendant of .dl-header.
       position: fixed coordinates are computed in positionDropdown() from
       the trigger's bounding rect and re-measured on open / scroll /
       resize / rotation.

       Why a portal: .dl-header and .dl-body both compute `z-index: 1`
       (pinned by the `.dl-sheet > :not(...)` rule) and the body is the
       later sibling, so the body subtree paints OVER the whole header
       subtree — no z-index inside the header could escape that stacking
       context (the z-index: 40 attempt below was measured NOT to work).
       As a positive-z child of .dl-layer the menu paints above the sheet
       body AND outside the sheet's overflow: hidden clipping. */
    position: fixed;
    z-index: 60;
    min-width: 220px;
    max-width: min(320px, calc(100vw - 16px));
    margin: 0;
    padding: 6px;
    list-style: none;
    border: 1px solid var(--dp-accent-border, rgba(255, 255, 255, 0.12));
    border-radius: 12px;
    /* OPAQUE surface: a solid warm-charcoal BASE with the palette deep-alt
       tint layered ON TOP via background-image. Even if a --dp-* token ever
       carries alpha, the composite can never be see-through (the owner's
       "washed out" menu items). */
    background-color: #14110e;
    background-image: linear-gradient(var(--dp-deep-alt, rgba(20, 17, 14, 0)), var(--dp-deep-alt, rgba(20, 17, 14, 0)));
    box-shadow: 0 18px 44px rgba(0, 0, 0, 0.6);
    animation: dl-fade 140ms ease;
  }
  .dl-dropdown-item {
    display: flex;
    align-items: center;
    /* PART J fix (Nxsha Space / VidVault / Cineverse): the provider name
       must start immediately after the icon with the normal flex gap —
       NOT pushed to the right edge. space-between distributed the 2-child
       case (icon + name, no badge) to opposite edges, which looked broken
       for every icon-bearing provider. Normal flow + a flexible name +
       badge pinned to the end via margin-left:auto keeps: icon-adjacent
       titles, right-aligned Default badges, truncation for long names,
       and correct alignment for non-icon providers (name takes the
       available row, badge still right). */
    justify-content: flex-start;
    gap: 10px;
    width: 100%;
    padding: 9px 11px;
    border: 0;
    border-radius: 8px;
    color: var(--color-text-muted, #c7c7cc);
    background: transparent;
    font-size: 0.74rem;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    transition: background 140ms ease, color 140ms ease;
  }
  .dl-dropdown-item:hover { background: var(--dp-accent-soft, rgba(255, 255, 255, 0.06)); color: var(--color-text, #f5f5f5); }
  .dl-dropdown-item.active { background: var(--dp-accent-soft, rgba(255, 255, 255, 0.1)); color: var(--color-text, #fff); }
  .dl-item-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dl-item-badge {
    flex: 0 0 auto;
    margin-left: auto;
    padding: 2px 7px;
    border-radius: 999px;
    color: var(--dp-deep, #0d0d0d);
    background: var(--dp-accent, #f5f5f5);
    font-size: 0.55rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .dl-close {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 1px solid var(--dp-accent-border, rgba(255, 255, 255, 0.14));
    border-radius: 50%;
    color: var(--color-text-muted, #b7b7bd);
    background: var(--dp-surface, rgba(245, 246, 250, 0.04));
    cursor: pointer;
    transition: color 180ms ease, border-color 180ms ease, background 180ms ease;
  }
  .dl-close:hover { color: var(--color-text, #fff); border-color: var(--dp-accent, rgba(255, 255, 255, 0.3)); background: var(--dp-accent-soft, rgba(255, 255, 255, 0.08)); }

  .dl-body {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  /* Phase 14: the built-in Mavero Downloader panel fills the body with its
     own scroll (the addon panel is a normal in-flow component, not an
     iframe) — same footprint the iframe area would take. */
  .dl-mavero-panel {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 16px 16px;
  }

  /* Phase D: embedded-sheet overlay for third-party provider/download pages.
     Covers the body when an embeddedSheetUrl is set — the iframe + error
     + external-open fallback reuse the SAME visual language as the provider
     iframes. The "Back" button returns to the downloader panel. */
  .dl-embedded-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface-2);
    z-index: 2;
  }
  .dl-embedded-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--line);
    flex: 0 0 auto;
  }
  .dl-embedded-back {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: rgba(245, 246, 250, .04);
    color: var(--ink);
    padding: 4px 12px;
    font: inherit;
    font-size: .72rem;
    font-weight: 700;
    cursor: pointer;
  }
  .dl-embedded-back:hover, .dl-embedded-back:focus-visible {
    border-color: var(--accent);
    color: var(--accent);
    outline: 0;
  }
  .dl-embedded-frame {
    flex: 1 1 auto;
    min-height: 0;
    border: 0;
    width: 100%;
    background: var(--surface-2);
  }
  .dl-embedded-error {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    text-align: center;
  }

  /* iframe area: occupies essentially all remaining sheet space. */
  .dl-frame-wrap {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    background: #000;
  }
  .dl-frame {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    background: #000;
  }
  .dl-frame.hidden { opacity: 0; pointer-events: none; }

  .dl-loading {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    color: var(--color-text-muted, #b7b7bd);
    background: var(--dp-deep, #0a0a10);
    font-size: 0.78rem;
  }
  .dl-spin { animation: dl-spin 0.9s linear infinite; }

  /* Empty / error state */
  .dl-empty {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 40px 20px;
    text-align: center;
    color: var(--color-text-muted, #b7b7bd);
    background: var(--dp-deep, #0a0a10);
  }
  .dl-empty h3 { margin: 6px 0 0; color: var(--color-text, #f5f5f5); font-size: 1rem; font-weight: 800; }
  .dl-empty p { margin: 0; max-width: 460px; color: var(--color-text-deep, #969696); font-size: 0.78rem; line-height: 1.6; }
  .dl-open-external {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    margin-top: 14px;
    padding: 10px 16px;
    border-radius: 999px;
    color: var(--dp-deep, #0d0d0d);
    background: var(--dp-accent, #f5f5f5);
    font-size: 0.78rem;
    font-weight: 800;
    text-decoration: none;
    transition: transform 180ms ease, box-shadow 180ms ease;
  }
  .dl-open-external:hover { transform: translateY(-1px); box-shadow: 0 8px 24px var(--dp-glow, rgba(255, 255, 255, 0.18)); }

  /* External-sub-server info banner. Shown for providers that open
     download servers in a separate browsing context (Cineverse today).
     This is an honest UX explanation — NOT a fake overlay. The banner
     sits between the iframe and the fallback bar, is dismissible, and
     does not change the iframe's behavior. */
  .dl-server-banner {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    padding: 10px 14px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    background: rgba(255, 176, 32, 0.06);
    color: #b7b7bd;
    font-size: 0.64rem;
    line-height: 1.45;
    flex: 0 0 auto;
  }
  .dl-server-banner-icon {
    flex: 0 0 auto;
    color: #ffb020;
    margin-top: 1px;
  }
  .dl-server-banner-copy {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .dl-server-banner-copy strong {
    color: #f5f5f5;
    font-weight: 700;
    font-size: 0.66rem;
  }
  .dl-server-banner-copy span {
    color: #969696;
    font-size: 0.6rem;
  }
  .dl-server-banner-close {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 50%;
    color: #969696;
    background: transparent;
    cursor: pointer;
    transition: color 180ms ease, border-color 180ms ease;
  }
  .dl-server-banner-close:hover { color: #f5f5f5; border-color: rgba(255, 255, 255, 0.28); }

  /* Restored "Try with year" alternate-URL FAB (Cineverse only —
     alternateUrl exists exclusively for the deterministic Cineverse
     title-slug provider). FIXED overlay at the sheet's BOTTOM-LEFT: the
     control and its label are fully transparent (no chip/panel behind the
     text) — only the small icon reads as the FAB; the label sits to the
     RIGHT of the icon and brightens on hover/focus. */
  .dl-year-fab {
    position: absolute;
    left: 14px;
    bottom: 14px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: transparent;
    border: 0;
    padding: 8px;
    font-family: inherit;
    font-size: 0.72rem;
    color: var(--color-text-muted, #b7b7bd);
    cursor: pointer;
    z-index: 5;
  }
  .dl-year-fab-label { background: transparent; }
  .dl-year-fab:hover, .dl-year-fab:focus-visible { color: var(--color-text, #f5f5f5); }
  /* The Cineverse external-server info banner occupies the sheet's bottom
     strip; lift the FAB above it so the two never overlap badly. */
  .dl-year-fab.dl-year-fab-lifted { bottom: 58px; }

  /* Desktop: center the sheet instead of bottom-anchoring, but keep the
     70vh height contract. */
  @media (min-width: 900px) {
    .dl-layer { align-items: center; padding: 20px; }
    .dl-sheet {
      border-bottom: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: var(--radius-xl, 26px);
    }
  }
  @media (max-width: 640px) {
    /* Phone view: give the embedded downloader more vertical room — the
       sheet fills 90% of the viewport (vh fallback first for older mobile
       browsers, then dvh where supported). Desktop/TV are untouched. */
    .dl-sheet { height: 90vh; height: 90dvh; max-height: 90vh; max-height: 90dvh; }
    .dl-header { padding: 10px 14px; gap: 10px; }
    .dl-header h2 { font-size: 0.92rem; }
    .dl-dropdown-trigger { padding: 7px 10px; font-size: 0.68rem; max-width: 150px; }
    .dl-server-banner { padding: 8px 12px; gap: 7px; }
    .dl-server-banner-copy strong { font-size: 0.62rem; }
    .dl-server-banner-copy span { font-size: 0.56rem; }
  }
  @media (prefers-reduced-motion: reduce) {
    .dl-sheet, .dl-backdrop, .dl-dropdown-menu { animation: none; transition: none; }
    .dl-spin { animation: none; }
  }

  @keyframes dl-sheet-in { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes dl-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes dl-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
</style>
