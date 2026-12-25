/**
 * Channel — Telegram auto-post admin page (redesign v2).
 *
 * Owns the /admin/channel surface:
 *   - the channel_posts table (filterable by status),
 *   - the "Set Webhook" action (the app calls Telegram setWebhook — the owner
 *     never needs the raw bot token),
 *   - the manual post flow (search → preview → send NOW, recorded as posted
 *     so the auto job can never propose the same item again).
 *
 * Config booleans are exposed as BOOLEANS ONLY — no secret value ever
 * reaches the client.
 */
import { fail } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/streaming/admin-auth';
import { env } from '$env/dynamic/private';
import type { Actions, PageServerLoad } from './$types';
import { POST_STATUSES, isManualPostKind, type ChannelPostKind } from '$lib/server/channel/caption';
import {
  countByStatus,
  listPosts,
  recordPostedRow,
} from '$lib/server/channel/store';
import { buildEnrichedPost, istToday } from '$lib/server/channel/scanner';
import {
  channelKeyboard,
  channelPostConfigured,
  channelTelegramConfigured,
  channelId,
  tgSendPhoto,
  tgSendMessage,
  tgSetWebhook,
} from '$lib/server/channel/telegram';

export const load: PageServerLoad = async ({ locals, url }) => {
  await requireAdmin(locals, { redirectTo: '/admin/channel' });

  const filterParam = url.searchParams.get('status');
  const filter = filterParam && (POST_STATUSES as readonly string[]).includes(filterParam) ? filterParam : null;

  const [posts, counts] = await Promise.all([
    listPosts(filter).catch(() => []),
    countByStatus().catch(() => ({}) as Record<string, number>),
  ]);

  return {
    posts,
    counts,
    filter,
    config: {
      bot: (env.TELEGRAM_BOT_TOKEN ?? '').trim().length > 0,
      channelId: (env.TELEGRAM_CHANNEL_ID ?? '').trim().length > 0,
      alertChat: (env.TELEGRAM_CHAT_ID ?? '').trim().length > 0,
      webhookSecret: (env.TELEGRAM_WEBHOOK_SECRET ?? '').trim().length > 0,
      tickSecret: (env.CHANNEL_TICK_SECRET ?? '').trim().length > 0,
      ready: channelTelegramConfigured(),
      postReady: channelPostConfigured(),
    },
    webhookUrl: `${url.origin}/api/channel/webhook`,
    tickUrl: `${url.origin}/api/channel/tick`,
  };
};

export const actions: Actions = {
  /** Telegram setWebhook with the standard secret header — result surfaced to the owner. */
  setWebhook: async ({ locals, url }) => {
    await requireAdmin(locals, { redirectTo: '/admin/channel' });
    const secret = (env.TELEGRAM_WEBHOOK_SECRET ?? '').trim();
    if (!secret) return fail(400, { message: 'TELEGRAM_WEBHOOK_SECRET is not set on this deployment.' });
    const result = await tgSetWebhook(`${url.origin}/api/channel/webhook`, secret);
    if (!result.ok) return fail(400, { message: `Telegram rejected setWebhook: ${result.description}` });
    return { ok: true as const, message: 'Webhook set — Telegram will now deliver button presses.' };
  },

  /** MANUAL POST: build + send to the channel IMMEDIATELY, record as posted. */
  sendPost: async ({ request, locals }) => {
    await requireAdmin(locals, { redirectTo: '/admin/channel' });
    const form = await request.formData();
    const tmdbId = Number(form.get('tmdbId'));
    const kind = String(form.get('kind') ?? '');
    const season = form.get('season') ? Number(form.get('season')) : null;
    // MULTI-EPISODE (owner rule, 2026-12-25): `episodes` carries the
    // multi-select as a comma-separated list ("2,3,4"); the legacy scalar
    // `episode` keeps working (single-episode behaviour intact). Merged,
    // deduped, ascending — ONE post lists every selected episode.
    const episodeValues: number[] = [];
    const episodesField = String(form.get('episodes') ?? '').trim();
    if (episodesField) {
      for (const part of episodesField.split(',')) {
        const n = Number(part.trim());
        if (Number.isInteger(n) && n >= 1) episodeValues.push(n);
      }
    }
    const episodeScalar = form.get('episode') ? Number(form.get('episode')) : null;
    if (episodeScalar !== null && Number.isInteger(episodeScalar) && episodeScalar >= 1) episodeValues.push(episodeScalar);
    const episodes = [...new Set(episodeValues)].sort((a, b) => a - b);
    // Forced-source code (owner spec, 2026-12-25): 'auto'/absent → no code;
    // unknown codes are ignored (code-less URL) — never an error.
    const sourceRaw = String(form.get('source') ?? '').trim();
    const sourceCode = sourceRaw && sourceRaw !== 'auto' ? sourceRaw : null;

    if (!Number.isInteger(tmdbId) || tmdbId < 1) return fail(400, { message: 'Invalid TMDB id.' });
    if (!isManualPostKind(kind)) return fail(400, { message: 'Unsupported post kind.' });
    if ((kind === 'episode' || kind === 'anime_episode') && (!season || season < 1 || episodes.length === 0)) {
      return fail(400, { message: 'Episode posts need a season and at least one selected episode.' });
    }
    if (episodes.length > 30) return fail(400, { message: 'A post can list at most 30 episodes.' });
    if (!channelPostConfigured()) {
      return fail(503, { message: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHANNEL_ID are not configured.' });
    }

    let post;
    try {
      const [firstEpisode, ...moreEpisodes] = episodes;
      post = await buildEnrichedPost(kind as ChannelPostKind, tmdbId, season, firstEpisode ?? null, {
        moreEpisodes,
        sourceCode,
      });
    } catch (error) {
      return fail(400, { message: error instanceof Error ? error.message : 'Could not build the post.' });
    }

    const keyboard = channelKeyboard(post.kind, post.trailerUrl, post.watchUrl);
    if (!keyboard) return fail(400, { message: 'The post has no watch URL — cannot send.' });

    let sent = post.backdropUrl
      ? await tgSendPhoto(channelId(), post.backdropUrl, post.caption, keyboard)
      : ({ ok: false, description: 'no backdrop' } as const);
    if (!sent.ok) sent = await tgSendMessage(channelId(), post.caption, keyboard);
    if (!sent.ok) return fail(400, { message: `Telegram send failed: ${sent.description}` });

    try {
      // MULTI-EPISODE storage (NO migration): ONE row PER covered episode,
      // all rows sharing the SAME caption + telegram channel message id —
      // the unique index records every covered episode as posted (the auto
      // job can never propose/send any of them again).
      const coveredEpisodes = post.episodeList.length > 0 ? post.episodeList : [post.episode];
      for (const coveredEpisode of coveredEpisodes) {
        await recordPostedRow(
          {
            kind: post.kind,
            tmdb_id: post.tmdbId,
            media_type: post.mediaType,
            season: post.season,
            episode: coveredEpisode,
            title: post.title,
            release_date: post.releaseDate ?? istToday(),
            caption: post.caption,
            backdrop_url: post.backdropUrl,
            trailer_url: post.trailerUrl,
            watch_url: post.watchUrl,
          },
          sent.messageId,
        );
      }
    } catch (error) {
      return fail(500, {
        message: `Sent to the channel (message ${sent.messageId}) but the DB record failed: ${error instanceof Error ? error.message : 'unknown'}`,
      });
    }
    return { ok: true as const, message: `Posted to the channel (message ${sent.messageId}).` };
  },
};
