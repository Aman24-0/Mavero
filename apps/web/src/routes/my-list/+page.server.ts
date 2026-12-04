import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// Part 3b: /my-list → /library 308 redirect (old bookmarks/links).
export const load: PageServerLoad = async ({ url }) => {
  throw redirect(308, `/library${url.search}`);
};
