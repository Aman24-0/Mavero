/**
 * Admin notification broadcast (2026-12-02).
 *
 *   GET  → the latest broadcasts (including expired ones) for the admin list.
 *   POST → publish one: { title, body, level?, linkUrl?, linkLabel?, expiresInDays? }
 *
 * Auth is requireAdmin (same guard as every other admin surface); the DB policy
 * is the second line of defence (public.is_admin()).
 */

import { json } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import type { RequestHandler } from './$types';

const LEVELS = new Set(['info', 'update', 'alert']);

export const GET: RequestHandler = async ({ locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });
  const { data } = await locals.supabase
    .from('app_notifications')
    .select('id, title, body, level, link_url, link_label, published_at, expires_at')
    .order('published_at', { ascending: false })
    .limit(50);
  return json({ ok: true, items: data ?? [] }, { headers: { 'cache-control': 'no-store' } });
};

export const POST: RequestHandler = async ({ request, locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });

  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'INVALID_BODY' }, { status: 400 });
  }

  const title = String(payload.title ?? '').trim().slice(0, 120);
  const body = String(payload.body ?? '').trim().slice(0, 1000);
  const level = LEVELS.has(String(payload.level)) ? String(payload.level) : 'info';
  const linkUrl = String(payload.linkUrl ?? '').trim().slice(0, 400) || null;
  const linkLabel = String(payload.linkLabel ?? '').trim().slice(0, 40) || null;
  const days = Number(payload.expiresInDays ?? 0);

  if (!title || !body) return json({ ok: false, error: 'TITLE_AND_BODY_REQUIRED' }, { status: 400 });
  // Only same-site or https links, so a broadcast can never point anywhere odd.
  if (linkUrl && !(linkUrl.startsWith('/') || linkUrl.startsWith('https://'))) {
    return json({ ok: false, error: 'LINK_MUST_BE_RELATIVE_OR_HTTPS' }, { status: 400 });
  }

  const expires_at = Number.isFinite(days) && days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : null;

  const { data, error } = await locals.supabase
    .from('app_notifications')
    .insert({ title, body, level, link_url: linkUrl, link_label: linkLabel, expires_at, created_by: locals.user?.id ?? null })
    .select('id')
    .single();

  if (error) return json({ ok: false, error: 'INSERT_FAILED', detail: error.message }, { status: 500 });
  return json({ ok: true, id: data?.id ?? null });
};

export const DELETE: RequestHandler = async ({ request, locals }) => {
  await requireAdmin(locals, { redirectTo: '/admin' });
  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: 'INVALID_ID' }, { status: 400 });
  const { error } = await locals.supabase.from('app_notifications').delete().eq('id', id);
  if (error) return json({ ok: false, error: 'DELETE_FAILED' }, { status: 500 });
  return json({ ok: true });
};
