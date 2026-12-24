/**
 * Telegram Channel auto-post — channel_posts data access (service-role only).
 *
 * The `channel_posts` table is OWNER-MANAGED (created outside this repo's
 * migrations) and is deliberately absent from `database.types.ts`, so every
 * access goes through a widened client (explicit `any`) — the repo-wide
 * pattern for owner-managed tables is payload casts; here the table name
 * itself is outside the generated union, so the client is widened once,
 * locally, and the row shape is enforced by the exported `ChannelPostRow`
 * type instead.
 *
 * Dedup contract: the table's UNIQUE index on
 * (kind, tmdb_id, coalesce(season,0), coalesce(episode,0)) is the permanent
 * dedup guard. Inserts ALWAYS use `ignoreDuplicates` → PostgREST
 * `ON CONFLICT DO NOTHING` (no target — required because the index is an
 * EXPRESSION index a column-list conflict target cannot match). A rejected
 * row therefore can never be re-proposed by the scanner.
 */

import { createSupabaseAdminClient } from '$lib/server/supabase/admin';
import type { ChannelPostKind } from './caption';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ChannelPostRow = {
  id: string;
  kind: ChannelPostKind;
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  season: number | null;
  episode: number | null;
  title: string;
  release_date: string | null;
  status: string;
  caption: string | null;
  backdrop_url: string | null;
  trailer_url: string | null;
  watch_url: string | null;
  telegram_alert_message_id: number | null;
  telegram_channel_message_id: number | null;
  error: string | null;
  created_at: string;
  posted_at: string | null;
  updated_at: string | null;
};

/** The payload shape for a new candidate row (caption pre-built). */
export type CandidateInsert = {
  kind: ChannelPostKind;
  tmdb_id: number;
  media_type: 'movie' | 'tv';
  season: number | null;
  episode: number | null;
  title: string;
  release_date: string | null;
  caption: string;
  backdrop_url: string | null;
  trailer_url: string | null;
  watch_url: string | null;
};

function client(): any {
  return createSupabaseAdminClient() as any;
}

/** Stable dedup key mirroring the table's unique index (null → 0). */
export function candidateKey(kind: string, tmdbId: number, season: number | null, episode: number | null): string {
  return `${kind}:${tmdbId}:${season ?? 0}:${episode ?? 0}`;
}

/**
 * Returns the keys that ALREADY exist among `keys` (any status — a rejected
 * or posted row must never be re-proposed). Bounded read: only the key
 * columns are selected.
 */
export async function existingCandidateKeys(keys: string[], kinds: ChannelPostKind[]): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const c = client();
  const { data, error } = await c
    .from('channel_posts')
    .select('kind,tmdb_id,season,episode')
    .in('kind', kinds)
    .limit(5000);
  if (error) throw new Error(`channel_posts key lookup failed: ${error.message}`);
  const present = new Set<string>();
  for (const row of (data ?? []) as Array<{ kind: string; tmdb_id: number; season: number | null; episode: number | null }>) {
    present.add(candidateKey(row.kind, row.tmdb_id, row.season, row.episode));
  }
  return new Set(keys.filter((k) => present.has(k)));
}

/** Inserts candidates; duplicates (any status) are skipped by the unique index. */
export async function insertCandidates(rows: CandidateInsert[]): Promise<number> {
  if (rows.length === 0) return 0;
  const c = client();
  const { error } = await c
    .from('channel_posts')
    .insert(rows, { ignoreDuplicates: true });
  if (error) throw new Error(`channel_posts insert failed: ${error.message}`);
  return rows.length;
}

/** True when an anime_top_airing row was created within the last `hours` hours. */
export async function hasRecentTopAiring(hours = 72): Promise<boolean> {
  const c = client();
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const { data, error } = await c
    .from('channel_posts')
    .select('id')
    .eq('kind', 'anime_top_airing')
    .gte('created_at', since)
    .limit(1);
  if (error) return false;
  return (data ?? []).length > 0;
}

/**
 * The tick's pick: up to `limit` pending rows whose approval message was
 * never sent, LATEST release first. Rows arrive ordered by
 * `release_date DESC, created_at DESC`; ties within one release date are
 * re-sorted by TMDB popularity through `fetchPopularity` (capped — see the
 * scanner's pickForApproval for the budget). anime_top_airing rows are
 * skipped unless regular rows leave slots free.
 */
export async function pickPendingForApproval(
  limit: number,
  fetchPopularity: (row: ChannelPostRow) => Promise<number>,
  popularityBudget = 12,
): Promise<ChannelPostRow[]> {
  const c = client();
  const { data, error } = await c
    .from('channel_posts')
    .select('*')
    .eq('status', 'pending')
    .is('telegram_alert_message_id', null)
    .order('release_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) throw new Error(`channel_posts pending lookup failed: ${error.message}`);
  const rows = (data ?? []) as ChannelPostRow[];
  const regular = rows.filter((r) => r.kind !== 'anime_top_airing');
  const topAiring = rows.filter((r) => r.kind === 'anime_top_airing');

  const picked: ChannelPostRow[] = [];
  let budget = popularityBudget;

  const pickFrom = async (pool: ChannelPostRow[]): Promise<void> => {
    let i = 0;
    while (picked.length < limit && i < pool.length) {
      const date = pool[i].release_date ?? '';
      const group: ChannelPostRow[] = [];
      while (i < pool.length && (pool[i].release_date ?? '') === date) {
        group.push(pool[i]);
        i += 1;
      }
      const remaining = limit - picked.length;
      if (group.length <= remaining) {
        picked.push(...group);
        continue;
      }
      // Tie larger than the remaining slots → popularity decides (budgeted).
      const probe = group.slice(0, Math.max(remaining, budget));
      const scored = await Promise.all(
        probe.map(async (row) => {
          if (budget <= 0) return { row, pop: 0 };
          budget -= 1;
          return { row, pop: await fetchPopularity(row).catch(() => 0) };
        }),
      );
      scored.sort((a, b) => b.pop - a.pop);
      picked.push(...scored.slice(0, remaining).map((s) => s.row));
    }
  };

  await pickFrom(regular);
  if (picked.length < limit) await pickFrom(topAiring);
  return picked.slice(0, limit);
}

export async function getPost(id: string): Promise<ChannelPostRow | null> {
  const c = client();
  const { data, error } = await c.from('channel_posts').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`channel_posts read failed: ${error.message}`);
  return (data ?? null) as ChannelPostRow | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

export async function markApprovalSent(id: string, messageId: number): Promise<void> {
  const c = client();
  const { error } = await c
    .from('channel_posts')
    .update({ telegram_alert_message_id: messageId, updated_at: nowIso() } as never)
    .eq('id', id);
  if (error) throw new Error(`channel_posts approval update failed: ${error.message}`);
}

export async function markPosted(id: string, channelMessageId: number): Promise<void> {
  const c = client();
  const { error } = await c
    .from('channel_posts')
    .update({
      status: 'posted',
      telegram_channel_message_id: channelMessageId,
      posted_at: nowIso(),
      error: null,
      updated_at: nowIso(),
    } as never)
    .eq('id', id);
  if (error) throw new Error(`channel_posts posted update failed: ${error.message}`);
}

export async function markRejected(id: string): Promise<void> {
  const c = client();
  const { error } = await c
    .from('channel_posts')
    .update({ status: 'rejected', error: null, updated_at: nowIso() } as never)
    .eq('id', id);
  if (error) throw new Error(`channel_posts reject update failed: ${error.message}`);
}

export async function setRowError(id: string, error: string): Promise<void> {
  const c = client();
  await c
    .from('channel_posts')
    .update({ error: error.slice(0, 500), updated_at: nowIso() } as never)
    .eq('id', id);
}

/**
 * MANUAL post bookkeeping: the row is recorded as 'posted' so the auto job
 * can never propose/send the same item again. An existing row (pending /
 * rejected / anything) is updated in place; a missing row is inserted
 * directly as posted.
 */
export async function recordPostedRow(row: CandidateInsert, channelMessageId: number): Promise<void> {
  const c = client();
  const postedPatch = {
    status: 'posted' as const,
    caption: row.caption,
    backdrop_url: row.backdrop_url,
    trailer_url: row.trailer_url,
    watch_url: row.watch_url,
    release_date: row.release_date,
    title: row.title,
    telegram_channel_message_id: channelMessageId,
    posted_at: nowIso(),
    error: null,
    updated_at: nowIso(),
  };

  const { data: existing } = await c
    .from('channel_posts')
    .select('id')
    .eq('kind', row.kind)
    .eq('tmdb_id', row.tmdb_id)
    .eq('season', row.season)
    .eq('episode', row.episode)
    .maybeSingle();

  if (existing?.id) {
    const { error } = await c.from('channel_posts').update(postedPatch as never).eq('id', existing.id);
    if (error) throw new Error(`channel_posts manual update failed: ${error.message}`);
    return;
  }

  const insertRow = {
    kind: row.kind,
    tmdb_id: row.tmdb_id,
    media_type: row.media_type,
    season: row.season,
    episode: row.episode,
    ...postedPatch, // carries title + the posted patch
  };
  const { error } = await c
    .from('channel_posts')
    .insert([insertRow] as unknown as never[], { ignoreDuplicates: true });
  if (error) {
    // Race guard: another writer inserted the same key between our select
    // and insert — fall back to updating that row instead of failing.
    if (!/duplicate key|conflict/i.test(error.message ?? '')) {
      throw new Error(`channel_posts manual insert failed: ${error.message}`);
    }
    const { data: raced } = await c
      .from('channel_posts')
      .select('id')
      .eq('kind', row.kind)
      .eq('tmdb_id', row.tmdb_id)
      .eq('season', row.season)
      .eq('episode', row.episode)
      .maybeSingle();
    if (!raced?.id) throw new Error(`channel_posts manual insert failed: ${error.message}`);
    const { error: updateError } = await c.from('channel_posts').update(postedPatch as never).eq('id', raced.id);
    if (updateError) throw new Error(`channel_posts manual update failed: ${updateError.message}`);
  }
}

/** Admin table listing (most recent first, optional status filter). */
export async function listPosts(status: string | null, limit = 100): Promise<ChannelPostRow[]> {
  const c = client();
  let query = c
    .from('channel_posts')
    .select('id,kind,tmdb_id,media_type,season,episode,title,release_date,status,posted_at,error,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw new Error(`channel_posts list failed: ${error.message}`);
  return (data ?? []) as ChannelPostRow[];
}

export async function countByStatus(): Promise<Record<string, number>> {
  const c = client();
  const { data, error } = await c
    .from('channel_posts')
    .select('status')
    .limit(2000);
  if (error) throw new Error(`channel_posts count failed: ${error.message}`);
  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as Array<{ status: string }>) {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
  }
  return counts;
}
