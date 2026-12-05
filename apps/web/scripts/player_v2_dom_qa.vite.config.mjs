// Vite build config for the PlayerControls rendered-DOM QA harness.
// Bundles the REAL src component (same compiler pipeline as production)
// with $lib resolved, as a static page headless Chromium can mount.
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
      // 2026-12 v3 port: the shell harness mounts PlayerShell, which imports
      // SvelteKit's $app/environment virtual — stub it so the bundle resolves
      // (browser=true; the QA runs in a real browser).
      '$app/environment': resolve(dirname(fileURLToPath(import.meta.url)), 'harness/app-environment-stub.js'),
      '$env/dynamic/public': resolve(dirname(fileURLToPath(import.meta.url)), 'harness/env-dynamic-public-stub.js'),
    },
  },
  build: {
    outDir: '/tmp/mavero-controls-qa-dist',
    emptyOutDir: true,
    minify: false,
    // 2026-12 v3 port: build BOTH the controls harness (index.html) AND the
    // shell harness (shell.html) so the v3 DOM QA can mount the REAL shell
    // for the lock/unlock-pill test (the unlock pill is shell-level).
    rollupOptions: {
      input: [
        resolve(dirname(fileURLToPath(import.meta.url)), 'harness/index.html'),
        resolve(dirname(fileURLToPath(import.meta.url)), 'harness/shell.html'),
      ],
    },
  },
});
