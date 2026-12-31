package com.mavero.app.data.network.dto

import kotlinx.serialization.Serializable

/**
 * ANDROID PHASE 3 — DTOs for the embed fallback (Part A/B) and the One Click
 * downloader (Part D). Field-for-field mirrors of the server shapes:
 *
 *  - GET /api/android/embeds
 *        → { ok, embeds: [{ id, name, slug, url, icon, badge }] }
 *        (apps/web/src/routes/api/android/embeds/+server.ts; icon/badge are
 *        nullable — badge is the source row's 'ads' | 'ad-free' id or null)
 *  - GET /api/downloader/oneclick?tmdb=&type=&season=&episode=
 *        → { ok, title, qualities, sources: [{ source, quality, languages,
 *            size, href, getUrl }], reason? }
 *        (apps/web/src/routes/api/downloader/oneclick/+server.ts →
 *        OneClickSource in $lib/server/downloader/oneclick.ts)
 *  - GET /api/downloader/oneclick/resolve?href=/get?t=…
 *        → { ok, url, filename, status }  |  502 { ok:false, reason }
 *        (apps/web/src/routes/api/downloader/oneclick/resolve/+server.ts)
 *
 * Error responses ride the shared ApiErrorDto ({ code, message }); the One
 * Click resolve failure answers { ok:false, reason } — mirrored below.
 */

/** One Mavero-managed embed source, ready to load in the WebView player. */
@Serializable
data class EmbedDto(
    val id: String,
    val name: String,
    val slug: String = "",
    /** HTTPS playback page for the CURRENT title/episode — load verbatim. */
    val url: String,
    val icon: String? = null,
    /** 'ads' | 'ad-free' | null — the source row's badge id. */
    val badge: String? = null,
)

@Serializable
data class EmbedsResponse(
    val ok: Boolean = false,
    val embeds: List<EmbedDto> = emptyList(),
    val error: ApiErrorDto? = null,
)

/** One One Click download card (quality/size/languages verbatim from upstream). */
@Serializable
data class OneClickSourceDto(
    /** Upstream mirror name (e.g. "Vault", "Harbor", "Summit", "Beacon"). */
    val source: String = "",
    /** Quality label verbatim ("4K", "1080p", "480p"). */
    val quality: String = "",
    /** Languages line (e.g. "Hindi + English") — empty when absent. */
    val languages: String = "",
    /** Size text verbatim ("64.89 GB") or "Size unknown". */
    val size: String = "",
    /** Relative "/get?t=…" href — the RESOLVE endpoint's input. */
    val href: String = "",
    /** Absolute https://streamrip.fun/get?t=… page URL (NOT the file). */
    val getUrl: String = "",
)

@Serializable
data class OneClickResponse(
    val ok: Boolean = false,
    val title: String = "",
    val qualities: List<String> = emptyList(),
    val sources: List<OneClickSourceDto> = emptyList(),
    /** Typed scrape-failure reason — present when sources could not be fetched. */
    val reason: String? = null,
    val error: ApiErrorDto? = null,
)

/** Response of GET /api/downloader/oneclick/resolve — the DIRECT file URL. */
@Serializable
data class OneClickResolveResponse(
    val ok: Boolean = false,
    /** The resolved direct download URL (server read ONE byte's Location). */
    val url: String = "",
    val filename: String = "",
    /** "302" | "301" | "200" — which upstream response produced the URL. */
    val status: Int? = null,
    /** Typed failure reason on the 502 path. */
    val reason: String? = null,
)
