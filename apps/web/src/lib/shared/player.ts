export type PlayerSourceType = 'direct' | 'embed' | 'unavailable' | 'error';
import type { SandboxPolicy, SandboxPolicyRuntime } from './sandbox-policy';
import type { SourceBadge, SourceBadgeConfig } from './source-presentation';
import type { PlayerControlsPosition } from './player-controls-position';

export type PlayerProtocol = 'hls' | 'dash' | 'mp4' | 'file' | 'unknown';

export type PlayerSubtitleTrack = {
  url: string;
  language?: string;
  label?: string;
  /** Round 36 E — origin tag ('vidstream' for Rivestream captions). */
  origin?: string;
};

export type PlayerQualityOption = {
  url: string;
  label?: string;
  height?: number;
  bitrate?: number;
  /**
   * Phase 6 (MAVERO Player): safe presentation metadata for one resolved
   * addon stream. `addonName` is the addon DISPLAY name (never a manifest
   * URL, database id or internal identifier) and `protocol` is the already
   * normalized playback protocol of THIS stream. Both are optional —
   * provider sources never populate them, and the source-sheet grouping
   * falls back gracefully when they are missing.
   */
  addonName?: string;
  protocol?: PlayerProtocol;
  /**
   * Phase 9 (MAVERO Player): rich ADDON-SUPPLIED stream metadata, preserved
   * verbatim from the addon response and displayed only when present. Every
   * field is untrusted plain text (rendered through Svelte's auto-escaping,
   * never raw-HTML rendered); Mavero NEVER fabricates a value for any of them —
   * a missing field stays absent so the UI can omit it entirely.
   */
  /** Addon-provided stream title (`stream.title`), when supplied. */
  title?: string;
  /** Addon-provided stream description (first line), when supplied. */
  description?: string;
  /** Audio languages detected in addon-supplied labels (e.g. ["Hindi"]). */
  audioLanguages?: string[];
  /** Container/format label derived from the addon filename/URL (e.g. "MKV"). */
  container?: string;
  /** Video codec label detected in addon-supplied text (e.g. "HEVC"). */
  codec?: string;
  /** Addon-provided filename (behaviorHints.filename), when supplied. */
  filename?: string;
  /** Addon-provided file size in bytes (behaviorHints.videoSize). */
  videoSize?: number;
  /** Addon-provided subtitle tracks (URLs already https-validated server-side). */
  subtitles?: PlayerSubtitleTrack[];
  /**
   * Phase 13: the usability verdict the SERVER's selection engine computed
   * for this stream (quality bucket, audio class, release weight, playback
   * path, composite rank). It travels with the stream so the client orders
   * and presents candidates WITHOUT a second ranking implementation. Absent
   * for non-addon sources and for streams resolved before Phase 13.
   */
  usability?: import('./stream-selection').StreamUsability;
};

/**
 * Phase 6: ONE internal quality option of the ACTIVE playback engine
 * (e.g. an hls.js ABR level). Engine-agnostic by design — the UI never
 * sees hls.js types (`Hls.Level`, `Hls.Events`, …). `id` is the stable
 * selection key handed back to the engine; `label` is pre-derived, safe
 * presentation text (height → "720p", bitrate fallback, else "Auto").
 */
export type PlayerInternalQualityOption = {
  id: string;
  label: string;
};

/**
 * Phase 10 (GOAL 18) audio-track surface (2026-10-16): one HLS audio track
 * as the engine reports it (hls.js audioTracks). `id` is the engine track
 * index; name/lang are the manifest-provided labels used verbatim (never
 * invented). Consumed by the player shell's audio selector.
 */
export type PlayerAudioTrackOption = {
  id: number;
  lang?: string;
  name?: string;
  default?: boolean;
};

/**
 * 2026-10 round 32 (VidCore Multi Stream): one playback server exposed by
 * the resolver (`metadata.servers`). `url` is the fully proxied https HLS
 * manifest; `label` is the server's display name ("Supreme", "Prime",
 * "Andromeda", …) rendered verbatim in the player's Server menu.
 */
export type PlayerServerOption = {
  url: string;
  label: string;
  server?: string;
  language?: string;
  qualities?: Array<{ label: string; url: string }>;
  /**
   * Round 42 — the entry's playback protocol. 'dash' for VidFlix rows
   * (one DASH .mpd per audio language — the VOD DASH engine); absent
   * means 'hls' (every pre-existing group — hls.js engine).
   * Round 50 — 'mp4' for VidMovies rows (direct MP4 files — the NATIVE
   * playback path; never hls.js, never the VOD DASH engine).
   */
  protocol?: 'hls' | 'dash' | 'mp4';
};

/**
 * Phase 6: generic quality-controller contract (spec §31). The active
 * playback engine exposes its internal quality selection through THIS
 * shape — currently implemented by PlayerViewport on top of the Phase 5
 * HLS engine. AUTO is the reserved id `PLAYER_AUTO_QUALITY_ID`.
 */
export type PlayerQualityController = {
  getOptions(): PlayerInternalQualityOption[];
  getSelected(): string | null;
  select(id: string): void;
};

/** Reserved selection id for automatic quality (HLS ABR) — spec §10/§34. */
export const PLAYER_AUTO_QUALITY_ID = 'auto';

export type PlayerSource = {
  type: PlayerSourceType;
  url: string | null;
  providerId: string;
  sourceId: string;
  mediaType: 'movie' | 'series' | 'anime';
  subtitles?: PlayerSubtitleTrack[];
  qualities?: PlayerQualityOption[];
  headers?: { referer?: string; origin?: string };
  sandboxPolicy?: SandboxPolicy;
  /**
   * Phase 11 (GOAL D): the FULL sandbox resolution provenance for embed
   * sources — configured (source-level, null = inherit) + provider-level +
   * EFFECTIVE policy. The playback runtime applies ONLY
   * `effectiveSandboxPolicy`; absent for direct/Stremio sources (no iframe).
   */
  sandboxRuntime?: SandboxPolicyRuntime;
  expiresAt?: string;
  metadata?: {
    title?: string;
    sourceName?: string;
    providerName?: string;
    protocol?: PlayerProtocol;
    note?: string;
    /**
     * Phase 7F (MegaPlay): the variants this source exposes at runtime
     * (e.g. ['sub','dub']). Populated by adapters that support
     * multiple audio tracks behind one source row.
     */
    variants?: string[];
    /**
     * Phase 7F (MegaPlay): the variant currently resolved into `url`
     * (e.g. 'sub' or 'dub'). Lets the source selector highlight the
     * active variant button without re-resolving.
     */
    selectedVariant?: string;
    /**
     * Phase 9 (MAVERO Player streams): rich ADDON-SUPPLIED metadata for ONE
     * resolved Stremio stream, carried by the Phase 3 per-stream adapter.
     * All fields are optional, untrusted plain text, and never invented —
     * the aggregate composer copies them into the stream's quality option
     * only when the addon actually supplied them.
     */
    streamDescription?: string;
    audioLanguages?: string[];
    streamContainer?: string;
    streamCodec?: string;
    filename?: string;
    videoSize?: number;
    /**
     * 2026-10 round 32 (VidCore Multi Stream): the ORDERED playback servers
     * the resolver exposed for this source — proxied https HLS URLs plus a
     * display label ("Supreme", "Prime", "Andromeda", …). `servers[0]` (when
     * present) is the same stream as `url`. The player renders the Server
     * menu from this list, switches between servers without re-resolving,
     * and auto-falls-back to the next entry when the active server dies.
     */
    servers?: Array<{
      url: string;
      label: string;
      server?: string;
      language?: string;
      qualities?: Array<{ label: string; url: string }>;
      /** Round 42 — per-entry protocol ('hls' | 'dash'); absent = 'hls'. Round 50 — 'mp4' added for VidMovies rows. */
      protocol?: 'hls' | 'dash' | 'mp4';
    }>;
    // Phase 4b: the defaultServer hint was removed — the default-source concept
    // is gone. The player plays the first resolved server (servers[0]).
  };
  error?: {
    code: string;
    message: string;
    status?: number;
  };
};

export type PlayerSourceOption = {
  id: string;
  name: string;
  status?: string;
  integrationType?: string;
  sandboxPolicy?: SandboxPolicy;
  /**
   * Player UI V2 (Part 1, Phase 1B): the source's PROVIDER slug — the
   * stable, admin-pinned identifier from the streaming registry (unique per
   * provider). Populated by the watch route from the public config's
   * provider row. Player layout changes scoped to one provider (Blue
   * Velvet Back/Fullscreen controls) compare THIS value, never the display
   * name. Absent when the provider row is unavailable.
   */
  providerSlug?: string;
  /**
   * Optional category name for grouping in the source selector.
   * Populated from the public streaming config's category assignments.
   * Sources without a category get categoryName = undefined and appear
   * under the "Other" / uncategorized group at the end of the list.
   */
  categoryName?: string;
  /**
   * Task 13: user-facing badge (e.g. 'ads' | 'ad-free'), copied from the
   * public streaming config's presentation metadata. Undefined/null
   * renders no badge; the label lookup is centralized in
   * shared/source-presentation.ts (never stored in PlayerShell).
   */
  badge?: SourceBadge;
  /**
   * MAVP-4 Issue 4: the source's EXTENSIBLE badge configurations (up to 3,
   * each with a controlled style variant), parsed from the stored badge
   * value (legacy enum mapped to its config; JSON array validated by the
   * total shared parser). Rendering uses label/variant only — the raw
   * stored value never reaches the component.
   */
  badges?: SourceBadgeConfig[];
  /**
   * Task 13: safe icon KEY (allowlist in shared/source-presentation.ts),
   * copied from the public streaming config. Rendering maps the key to a
   * component with a guaranteed default fallback (SourceIcon.svelte) —
   * never SVG/HTML from the database.
   */
  icon?: string;
  /**
   * Phase 7F (MegaPlay): optional playback variants exposed by a single
   * source. When present, the source selector renders inline variant
   * toggle buttons (e.g. SUB | DUB) inside this source option — both
   * variants belong to the SAME provider/source, just different audio
   * tracks. Switching variant does NOT switch providers; it asks the
   * resolver to re-resolve with a different `variant` field on the
   * request. Only providers that explicitly expose variants
   * (currently only MegaPlay) populate this field.
   */
  variants?: string[];
  /**
   * Player redesign: the Admin-configured Landscape-control placement for
   * THIS source (parsed + bounded from the source's
   * `capabilities.player_controls_position` by the watch route via
   * `controlsPositionFromCapabilities`). null/undefined = default
   * bottom-right positioning (all legacy sources). Parsed server-data →
   * option mapping happens exactly once per option; the shell only reads
   * the already-validated value for the ACTIVE sourceId.
   */
  controlsPosition?: PlayerControlsPosition | null;
};

export type PlayerEpisode = {
  id: string;
  number: number;
  season: number;
  title: string;
  overview?: string;
  runtime?: string;
  still?: string;
  /** Part 5 — the episode's air date (ISO YYYY-MM-DD from TMDB). Joined into
   *  the image-card meta row ("62 min · Jun 26, 2026"). Optional. */
  airDate?: string;
};

export type PlayerEpisodeTarget = {
  season: number;
  episode: number;
  title?: string;
};

// Task 6 (2026-10-15) — in-sheet season switching (PlayerShell episode
// sheet). These types extend the EXISTING episode data contracts — no new
// API and no separate playback state system:
export type PlayerSeasonOption = {
  number: number;
  episodeCount?: number;
};
export type PlayerSeasonView = {
  season: number;
  episodes: PlayerEpisode[];
  state: 'loading' | 'error' | 'ready';
};

export type PlayerContentContext = {
  id: string;
  type: 'movie' | 'series' | 'anime';
  title: string;
  poster?: string;
  backdrop?: string;
  /**
   * Player V2 remaining fixes (2026-10): the item's authoritative NUMERIC
   * TMDB id (from `externalIds.tmdb`), when the content is TMDB-backed.
   *
   * REQUIRED for the optional player lookups (VDRK subtitles, TheIntroDB):
   * production catalog ids are PREFIXED (`movie-24428`, `series-1399` — the
   * TMDB adapter's normalized shape), and the lookups' strict TMDB-id
   * validation rejected every production title at the gate ("No subtitles
   * available" with no request ever issued). The catalog `id` stays the
   * routing/progress identity; this field carries the external identity.
   */
  tmdbId?: string;
  /**
   * Round 50 (approved-concept paused metadata card): optional catalog
   * metadata the watch page ALREADY has loaded — plumbed through so the
   * player can render the paused title card WITHOUT new data fetching.
   * Every field is optional; nothing is ever invented.
   */
  year?: number | string;
  genres?: string[];
  runtime?: string;
  overview?: string;
  /** Part 4 — the TMDB title logo (transparent PNG) URL, fetched + cached
   *  server-side. Rendered as the title in the paused metadata card; falls
   *  back to the styled text title when absent. */
  logoUrl?: string;
  /** Part 4 — the TMDB vote average (0–10). Joined into the paused meta row
   *  as ★ rating · runtime · year · genres. Optional; absent = no star. */
  rating?: number;
};

export type PlayerProgressEvent = {
  currentTime: number;
  duration: number;
  completed: boolean;
  reason: 'progress' | 'pause' | 'source-change' | 'ended' | 'close' | 'visibility';
};

export type PlayerPlaybackState =
  | 'initial-loading'
  | 'resolving'
  | 'preparing'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'seeking'
  | 'switching-source'
  | 'completed'
  | 'error'
  | 'source-unavailable'
  | 'unsupported-format'
  | 'embed-loading'
  | 'embed-unavailable'
  | 'provider-error'
  | 'unsupported'
  | 'unavailable'
  | 'offline'
  /**
   * Player UI V2 (Part 1, Phase 1C): the resolver CONFIRMED that this title
   * does not exist on the selected source (typed TITLE_NOT_AVAILABLE error —
   * emitted ONLY by adapters whose verified upstream contract supports the
   * conclusion). Distinct from 'unavailable' (provider outage / content not
   * yet prepared), which keeps the provider-availability messaging.
   */
  | 'title-unavailable';

/**
 * Player UI V2 (Part 1, Phase 1B): the STABLE provider identifier for Blue
 * Velvet — the provider row's unique `slug` (migration
 * 20261112000000_blue_velvet_provider.sql, unique constraint on
 * streaming_providers.slug). Player-shell layout changes scoped to Blue
 * Velvet key on THIS value — never on a display-name string.
 */
export const BLUEVELVET_PROVIDER_SLUG = 'blue-velvet' as const;

/** True when the given stable provider slug identifies Blue Velvet. */
export function isBlueVelvetProvider(providerSlug: string | null | undefined): boolean {
  return providerSlug === BLUEVELVET_PROVIDER_SLUG;
}

export const playbackSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function formatPlayerTime(value: number) {
  const safe = Math.max(0, Math.round(value || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`;
}
