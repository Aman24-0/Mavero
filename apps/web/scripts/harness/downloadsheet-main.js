// Mounts the REAL DownloadSheet for the provider-dropdown stacking QA
// driver (scripts/downloadsheet_dropdown_qa.mjs). window.mountDownloadSheet(props)
// mirrors the DetailPage wiring (open/paletteStyle/providers/media context).
// The provider list reproduces the owner's menu: One Click (native, default),
// Mavero Downloader, Multi_Links, Multi_Server, HQ - ORG Audio.
import { mount } from 'svelte';
import DownloadSheet from '$lib/components/DownloadSheet.svelte';

const provider = (over) => ({
  id: 'p-x',
  name: 'Provider',
  slug: 'provider',
  enabled: true,
  isDefault: false,
  ordering: 1,
  icon: null,
  description: null,
  supportsMovie: true,
  supportsTv: true,
  movieUrlTemplate: 'https://dl.example.com/{titleSlug}',
  tvUrlTemplate: 'https://dl.example.com/tv/{titleSlug}',
  type: 'embed',
  ...over,
});

const PROVIDERS = [
  provider({ id: 'p-oneclick', name: 'One Click', slug: 'oneclick', isDefault: true, ordering: 0, movieUrlTemplate: null, tvUrlTemplate: null, type: 'native' }),
  provider({ id: 'p-mavero', name: 'Mavero Downloader', slug: 'mavero-downloader', ordering: 1 }),
  provider({ id: 'p-multilinks', name: 'Multi_Links', slug: 'multi-links', ordering: 2, movieUrlTemplate: 'https://multi.example.com/{titleSlug}', tvUrlTemplate: 'https://multi.example.com/tv/{titleSlug}' }),
  provider({ id: 'p-multiserver', name: 'Multi_Server', slug: 'multi-server', ordering: 3 }),
  provider({ id: 'p-hqorg', name: 'HQ - ORG Audio', slug: 'hq-org', ordering: 4 }),
];

// 12 providers → a menu taller than the sheet body, used to prove the menu
// escapes the sheet's overflow: hidden clipping.
const TALL_PROVIDERS = [
  PROVIDERS[0],
  ...Array.from({ length: 11 }, (_, i) =>
    provider({ id: `p-extra-${i}`, name: `Provider ${String(i + 1).padStart(2, '0')}`, slug: `provider-${i}`, ordering: i + 1 })
  ),
];

window.mountDownloadSheet = (props) => {
  const host = document.getElementById('host');
  return mount(DownloadSheet, {
    target: host,
    props: {
      open: true,
      title: 'Dune: Part Two',
      providers: PROVIDERS,
      providersLoading: false,
      providersFailed: false,
      onRetryProviders: () => {},
      selectedProviderId: null,
      mediaType: 'movie',
      tmdbId: '693134',
      contentId: 'movie-693134',
      contentType: 'movie',
      season: undefined,
      episode: undefined,
      releaseYear: 2024,
      onClose: () => { window.__sheetClosed = (window.__sheetClosed ?? 0) + 1; },
      paletteStyle: '',
      ...props,
    },
  });
};

// The 12-provider set used by the tall-menu (overflow-clip escape) phase.
window.__tallProviders = TALL_PROVIDERS;
