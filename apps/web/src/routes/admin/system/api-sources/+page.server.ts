/**
 * Redirect: /admin/system/api-sources → /admin/embed
 * The Providers + Sources tabs merged into one EMBED page (redesign v2).
 */
import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  throw redirect(307, '/admin/embed');
};
