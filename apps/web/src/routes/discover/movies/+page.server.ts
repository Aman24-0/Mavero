import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Legacy compatibility redirect (target retargeted in Discover P5).
//
// /discover/movies is no longer a canonical destination. It first
// pointed at /movies (Navigation & Settings Redesign, Phase 1); since
// Discover redesign P5 the /movies Explorer page itself redirects to
// the Discover grid — so this redirect points STRAIGHT at
// /discover?type=movie (no 308-to-308 chain). This directory is
// intentionally redirect-only, exactly like the existing /profile and
// /settings compatibility routes.
export const load: PageServerLoad = () => {
  throw redirect(308, `/discover?type=movie`);
};
