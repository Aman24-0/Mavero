// Mounts the REAL OneClickDownload (native downloader panel) for the DOM QA
// driver (scripts/oneclick_dom_qa.mjs). window.mountOneClick(props) mirrors
// the DownloadSheet wiring (mediaType/tmdbId/season/episode/title/provider).
import { mount } from 'svelte';
import OneClickDownload from '$lib/components/OneClickDownload.svelte';

window.mountOneClick = (props) => {
  const host = document.getElementById('host');
  return mount(OneClickDownload, {
    target: host,
    props: {
      mediaType: 'movie',
      tmdbId: '693134',
      title: 'Dune: Part Two',
      providerName: 'One Click',
      ...props,
    },
  });
};

// 2026-12-23 — sheet-wide poster background QA: mounts the REAL DownloadSheet
// (native One Click provider active) so the SHEET-level artwork layers
// (.dl-artwork + .dl-artwork-scrim) can be asserted — the panel itself no
// longer carries background layers.
import DownloadSheet from '$lib/components/DownloadSheet.svelte';

const SHEET_PROVIDERS = [
  {
    id: 'p-oneclick', name: 'One Click', slug: 'oneclick', enabled: true, isDefault: true, ordering: 0,
    icon: null, description: null, supportsMovie: true, supportsTv: true,
    movieUrlTemplate: null, tvUrlTemplate: null, type: 'native',
  },
];

window.mountSheet = (props) => {
  const host = document.getElementById('host');
  return mount(DownloadSheet, {
    target: host,
    props: {
      open: true,
      title: 'Dune: Part Two',
      providers: SHEET_PROVIDERS,
      providersLoading: false,
      providersFailed: false,
      onRetryProviders: () => {},
      selectedProviderId: null,
      mediaType: 'movie',
      tmdbId: '693134',
      contentId: 'movie-693134',
      contentType: 'movie',
      releaseYear: 2024,
      onClose: () => {},
      paletteStyle: '',
      ...props,
    },
  });
};
