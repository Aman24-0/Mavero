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
