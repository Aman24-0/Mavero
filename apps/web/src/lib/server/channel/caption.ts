/**
 * Telegram Channel auto-post — caption design (our own, HTML parse mode).
 *
 * One caption builder for every channel post kind. The caption is STORED on
 * the channel_posts row at candidate-insertion time, so the approval request,
 * the final channel post and the admin preview all render the exact same
 * text. Only the inline buttons differ per surface (approve/reject vs watch
 * links) — those are built by the telegram module from the row's URL columns.
 *
 * DESIGN (deliberately ours, not a copy of any sample):
 *   line 1  title (+year)
 *   line 2  the kind tag (theatre / OTT / new / full drop)
 *   blank
 *   line 3  rating · runtime · genres
 *   line 4  date
 *   blank
 *   overview (≤ 200 chars, whitespace-collapsed)
 * Episodes follow the episode shape (series → S#E# · title → date → overview)
 * with no tag line; the anime top-airing post is a compact top-3 list.
 *
 * HTML parse mode: EVERY dynamic string is escaped (`&`, `<`, `>`) before it
 * is embedded — a title containing `<` can never break or inject markup into
 * the Telegram message.
 */

export type ChannelPostKind =
  | 'movie_theatre'
  | 'movie_ott'
  | 'series_new'
  | 'season_new'
  | 'episode'
  | 'anime_episode'
  | 'anime_top_airing';

export const CHANNEL_POST_KINDS: readonly ChannelPostKind[] = [
  'movie_theatre',
  'movie_ott',
  'series_new',
  'season_new',
  'episode',
  'anime_episode',
  'anime_top_airing',
];

/** Kinds the admin manual-post sheet may choose (top-airing is auto-only). */
export const MANUAL_POST_KINDS: readonly ChannelPostKind[] = [
  'movie_theatre',
  'movie_ott',
  'series_new',
  'season_new',
  'episode',
  'anime_episode',
];

export const POST_STATUSES = ['pending', 'approved', 'rejected', 'posted', 'failed'] as const;

export function isChannelPostKind(value: unknown): value is ChannelPostKind {
  return typeof value === 'string' && (CHANNEL_POST_KINDS as readonly string[]).includes(value);
}

export function isManualPostKind(value: unknown): value is ChannelPostKind {
  return typeof value === 'string' && (MANUAL_POST_KINDS as readonly string[]).includes(value);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-24' → '24 Dec 2026' (non-dates pass through untouched). */
export function dateLabel(iso: string | null | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  if (!match) return iso ?? '';
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

/** Escapes a dynamic string for Telegram HTML parse mode. */
export function escHtml(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Collapses whitespace and trims the overview to ≤ max chars (never mid-word). */
export function trimOverview(text: string | null | undefined, max = 200): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).replace(/[\s,;:.\-–—]+$/, '') + '…';
}

function fmtRating(vote: number | null | undefined): string {
  return typeof vote === 'number' && vote > 0 ? `⭐ ${vote.toFixed(1)}/10` : '';
}

function joinBlocks(lines: string[]): string {
  // Collapse consecutive blank lines so the caption never doubles up gaps.
  return lines.filter((line, i, all) => !(line === '' && all[i - 1] === '')).join('\n').trim();
}

/** Multi-episode cap: past this many episodes the compact range line wins. */
const MAX_EPISODE_LINES = 5;

/**
 * The `▶️` episode lines for episode / anime_episode captions.
 *   1 episode (or no list)  → the original single-episode line (byte-identical)
 *   2..5 episodes           → one line per episode (existing style, repeated)
 *   > 5 consecutive         → compact `▶️ S1E1–E9` line (owner's suggested form)
 *   > 5 non-consecutive     → first 5 lines + a compact `… +N more` tail
 */
function episodeCaptionLines(data: CaptionData): string[] {
  const list = data.episodes ?? [];
  if (list.length <= 1) {
    return [`▶️ <b>S${data.season ?? 1}E${data.episode ?? 1}${data.episodeTitle ? ` · ${escHtml(data.episodeTitle)}` : ''}</b>`];
  }
  const singleLine = (ep: number, epTitle: string | null | undefined): string =>
    `▶️ <b>S${data.season ?? 1}E${ep}${epTitle ? ` · ${escHtml(epTitle)}` : ''}</b>`;
  const sorted = [...list].sort((a, b) => a.episode - b.episode);
  if (sorted.length > MAX_EPISODE_LINES) {
    const first = sorted[0].episode;
    const last = sorted[sorted.length - 1].episode;
    const consecutive = last - first + 1 === sorted.length;
    if (consecutive) return [`▶️ <b>S${data.season ?? 1}E${first}–E${last}</b>`];
    const lines = sorted.slice(0, MAX_EPISODE_LINES).map((e) => singleLine(e.episode, e.title));
    lines.push(`▶️ <b>… +${sorted.length - MAX_EPISODE_LINES} more</b>`);
    return lines;
  }
  return sorted.map((e) => singleLine(e.episode, e.title));
}

/** Every detail the caption builder needs for one post (scanner/preview supply it). */
export type CaptionData = {
  kind: ChannelPostKind;
  /** Row title: movie title, or the SERIES title for episodic kinds. */
  title: string;
  year?: string | null;
  voteAverage?: number | null;
  runtimeMins?: number | null;
  genres?: string | null;
  /** Display date (ISO YYYY-MM-DD → label). */
  dateIso?: string | null;
  overview?: string | null;
  season?: number | null;
  episode?: number | null;
  episodeTitle?: string | null;
  /**
   * MULTI-EPISODE posts (owner rule, 2026-12-25): episodes that drop the
   * same day share ONE post. Every episode gets its own `▶️ S#E# · title`
   * line (the existing single-episode style, repeated); a long consecutive
   * run (> 5) collapses to the compact `S#E1–E9` line the owner suggested.
   * When present and non-single, `episode`/`episodeTitle` are ignored for
   * the episode lines (the list wins) — single-episode behaviour is intact
   * when the list is absent or has exactly one entry.
   */
  episodes?: Array<{ episode: number; title?: string | null }>;
  /** Episode count for season_new. */
  episodeCount?: number | null;
  /** Top-airing list lines (built by the scanner, pre-escaped HTML). */
  listLines?: string[];
};

/** Builds the stored caption (HTML) for one post. */
export function buildCaption(data: CaptionData): string {
  const title = escHtml(data.title);
  const year = data.year ? ` (${escHtml(String(data.year))})` : '';
  const date = dateLabel(data.dateIso);
  const dateLine = date ? `📅 ${escHtml(date)}` : '';
  const overview = trimOverview(data.overview);
  const rating = fmtRating(data.voteAverage);
  const runtime = typeof data.runtimeMins === 'number' && data.runtimeMins > 0 ? `⏱ ${data.runtimeMins}m` : '';
  const genres = data.genres ? escHtml(data.genres) : '';
  const meta = [rating, runtime, genres].filter(Boolean).join(' · ');

  switch (data.kind) {
    case 'movie_theatre':
      return joinBlocks([
        `🎬 <b>${title}</b>${year}`,
        `🎟️ <b>Now in Theatres</b> (CAM print)`,
        '',
        meta,
        dateLine,
        '',
        overview,
      ]);

    case 'movie_ott':
      return joinBlocks([
        `🎬 <b>${title}</b>${year}`,
        `📺 <b>Now Streaming on OTT</b>`,
        '',
        meta,
        dateLine,
        '',
        overview,
      ]);

    case 'series_new':
      return joinBlocks([
        `📺 <b>${title}</b>${year}`,
        `🆕 <b>New Series Premiere</b>`,
        '',
        meta,
        dateLine,
        '',
        overview,
      ]);

    case 'season_new': {
      const eps = typeof data.episodeCount === 'number' && data.episodeCount > 0 ? `${data.episodeCount} episodes` : '';
      const seasonMeta = [rating, eps, genres].filter(Boolean).join(' · ');
      return joinBlocks([
        `📺 <b>${title}</b>${year}`,
        `🆕 <b>Season ${data.season ?? 1} · Full Drop</b>`,
        '',
        seasonMeta,
        dateLine,
        '',
        overview,
      ]);
    }

    case 'episode':
    case 'anime_episode': {
      const epLines = episodeCaptionLines(data);
      return joinBlocks([
        `📺 <b>${title} — Season ${data.season ?? 1}</b>`,
        ...epLines,
        dateLine,
        '',
        overview,
      ]);
    }

    case 'anime_top_airing': {
      const lines = data.listLines ?? [];
      return joinBlocks([
        `🔥 <b>Top Airing Anime</b>`,
        '',
        ...lines,
        dateLine,
        overview,
      ]);
    }
  }
}
