/**
 * Shim for `$env/dynamic/private` in the standalone Netlify function bundles
 * (build_warm_function.mjs + build_livetv_scheduler_function.mjs). In the
 * SvelteKit app this module is provided by the framework; in the bundled
 * Netlify background functions the runtime env is plain process.env (Netlify
 * injects the site's environment variables into every function).
 *
 * Phase 2 (2026-12-08, large-removal): the adapter-build-executor that
 * originally used this shim was deleted with the CloudStream Extension
 * feature. The shim survives because the warm-scheduler and livetv-scheduler
 * builders reuse it.
 */

export const env = process.env as Record<string, string | undefined>;
