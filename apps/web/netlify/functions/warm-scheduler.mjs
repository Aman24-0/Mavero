// MAVERO warm-scheduler — GENERATED FILE (scripts/build_warm_function.mjs).
// Do not edit; regenerate with `pnpm build` (emitted only when WARM_CRON is set).
import { createRequire as __createRequire } from 'node:module';
const require = __createRequire(import.meta.url);

// scripts/warm-scheduler-entry.ts
var config = { schedule: "*/5 * * * *" };
async function handler() {
  const startedAt = Date.now();
  const warmSecret = process.env["WARM_SECRET"] ?? "";
  const siteUrl = process.env["URL"] ?? process.env["DEPLOY_PRIME_URL"] ?? "";
  if (!warmSecret || !siteUrl) {
    console.error("[warm-scheduler] unconfigured: missing WARM_SECRET or URL");
    return new Response(JSON.stringify({ ok: false, error: { code: "SCHEDULER_UNCONFIGURED" } }), {
      status: 503,
      headers: { "content-type": "application/json" }
    });
  }
  try {
    const response = await fetch(`${siteUrl}/api/internal/warm`, {
      method: "POST",
      headers: { "x-warm-secret": warmSecret },
      signal: AbortSignal.timeout(1e4)
    });
    const elapsed = Date.now() - startedAt;
    console.info(`[warm-scheduler] warm call completed: ${response.status} in ${elapsed}ms`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.info(`[warm-scheduler] warm call failed (silent): ${detail.slice(0, 120)}`);
  }
  return new Response(null, { status: 204 });
}
export {
  config,
  handler as default
};
