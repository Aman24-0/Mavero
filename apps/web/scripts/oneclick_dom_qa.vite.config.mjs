// Vite build config for the OneClickDownload rendered-DOM QA harness.
// Same compiler pipeline as production, $lib resolved, static page mount.
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export default defineConfig({
  root: resolve(dirname(fileURLToPath(import.meta.url)), 'harness'),
  base: './',
  plugins: [svelte({ compilerOptions: { compatibility: { componentApi: 4 } } })],
  resolve: {
    alias: {
      $lib: resolve(root, 'src/lib'),
      $components: resolve(root, 'src/lib/components'),
    },
  },
  build: {
    outDir: '/tmp/mavero-oneclick-qa-dist',
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: [resolve(dirname(fileURLToPath(import.meta.url)), 'harness/oneclick.html')],
    },
  },
});
