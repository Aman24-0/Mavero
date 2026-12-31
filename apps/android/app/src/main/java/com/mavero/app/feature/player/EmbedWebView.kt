package com.mavero.app.feature.player

import android.annotation.SuppressLint
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.mavero.app.data.network.dto.EmbedDto
import kotlinx.coroutines.delay

/**
 * ANDROID PHASE 3 (Part B2) — the embed WebView player.
 *
 * Correctness matters here (a third-party player page inside the app):
 *  - settings per the task contract: JS + DOM storage + media-without-gesture
 *    + JS window access ON; file access OFF; mixed content NEVER; wide
 *    viewport + overview; zoom controls off;
 *  - WebChromeClient: onShowCustomView / onHideCustomView (fullscreen video
 *    inside the embed) + onProgressChanged (loading bar);
 *  - WebViewClient: navigation stays INSIDE the WebView; external schemes
 *    (intent:/market:/tel:…) are blocked outright — a real http(s) navigation
 *    away from the embed would also be blocked (keep it simple and safe);
 *  - main-frame errors AND a ~20s blank/no-finish timeout both report the
 *    embed as failed so the ViewModel walks to the next one;
 *  - lifecycle: onPause + pauseTimers on ON_PAUSE, onResume + resumeTimers
 *    on ON_RESUME; the WebView is DESTROYED when the composable leaves;
 *  - the surface is black and fills the player route (full-screen, no bottom
 *    nav — the Phase 2 route owns the window);
 *  - NO BackHandler here: the screen-level back handler closes the player
 *    (stops playback), it never merely pops WebView history (task contract).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun EmbedWebView(
    embed: EmbedDto,
    onFailed: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current

    var loadProgress by remember(embed.id) { mutableIntStateOf(0) }
    var pageFinished by remember(embed.id) { mutableStateOf(false) }
    var mainFrameFailed by remember(embed.id) { mutableStateOf(false) }
    // The ChromeClient's fullscreen custom view, rendered as a top overlay.
    var customView by remember { mutableStateOf<View?>(null) }
    var customViewCallback by remember { mutableStateOf<WebChromeClient.CustomViewCallback?>(null) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    // Failure timers: a totally blank page at ~20s OR a load that never
    // finishes at ~45s both report the embed as failed (next embed walks in).
    LaunchedEffect(embed.id) {
        delay(20_000)
        if (!pageFinished && loadProgress == 0 && !mainFrameFailed) {
            mainFrameFailed = true
            onFailed()
        }
        delay(25_000)
        if (!pageFinished && !mainFrameFailed) {
            mainFrameFailed = true
            onFailed()
        }
    }
    LaunchedEffect(pageFinished, mainFrameFailed) {
        if (mainFrameFailed) return@LaunchedEffect
        // A "finished" page that stayed effectively blank (progress never
        // moved off 0) is treated as a failure too.
        if (pageFinished && loadProgress == 0) {
            delay(3_000)
            if (loadProgress == 0 && !mainFrameFailed) {
                mainFrameFailed = true
                onFailed()
            }
        }
    }

    // Lifecycle: pause/resume the WebView (and its timers) with the host.
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            webViewRef?.let { webView ->
                when (event) {
                    Lifecycle.Event.ON_PAUSE -> {
                        webView.onPause()
                        webView.pauseTimers()
                    }
                    Lifecycle.Event.ON_RESUME -> {
                        webView.onResume()
                        webView.resumeTimers()
                    }
                    else -> Unit
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Destroy the WebView when leaving the player (or switching embeds).
    DisposableEffect(embed.id) {
        onDispose {
            webViewRef?.apply {
                stopLoading()
                loadUrl("about:blank")
                clearHistory()
                (parent as? ViewGroup)?.removeAllViews()
                destroy()
            }
            webViewRef = null
        }
    }

    Box(modifier = modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            factory = { ctx ->
                WebView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    setBackgroundColor(android.graphics.Color.BLACK)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.mediaPlaybackRequiresUserGesture = false
                    // The spec's "javaScriptCanAccessWindows" maps to this flag
                    // (some players need window access). Multiple-windows stays
                    // OFF — with no onCreateWindow handler every window.open
                    // would be swallowed; OFF lets it navigate this WebView,
                    // where the same-host rule below keeps it inside.
                    settings.javaScriptCanOpenWindowsAutomatically = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = true
                    settings.builtInZoomControls = false
                    settings.displayZoomControls = false
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            val url = request.url
                            val scheme = url.scheme?.lowercase()
                            // Keep the embed's own flows inside the WebView;
                            // block external schemes and off-site http(s) hops.
                            return when (scheme) {
                                "http", "https" -> {
                                    // NOTE: getOrNull() lives INSIDE the let — outside it
                                    // the whole expression would be Result<...>? (the ?. on
                                    // view.url propagates nullability) and .getOrNull()
                                    // would be an unsafe call on a nullable receiver.
                                    val host = view.url?.let { runCatching { java.net.URI(it).host }.getOrNull() }
                                    val nextHost = url.host
                                    host != null && nextHost != null && host != nextHost
                                }
                                else -> true // intent:/market:/tel:/mailto:/… — blocked
                            }
                        }

                        override fun onPageFinished(view: WebView, url: String?) {
                            pageFinished = true
                        }

                        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                            // Only MAIN-frame failures count — subresource 404s
                            // are routine on third-party player pages.
                            if (request.isForMainFrame) {
                                mainFrameFailed = true
                                onFailed()
                            }
                        }
                    }
                    webChromeClient = object : WebChromeClient() {
                        override fun onProgressChanged(view: WebView?, newProgress: Int) {
                            if (newProgress > loadProgress) loadProgress = newProgress
                        }

                        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                            (view.parent as? ViewGroup)?.removeView(view)
                            customViewCallback = callback
                            customView = view
                        }

                        override fun onHideCustomView() {
                            customView = null
                            customViewCallback?.onCustomViewHidden()
                            customViewCallback = null
                        }
                    }
                    webViewRef = this
                    loadUrl(embed.url)
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        // Fullscreen video inside the embed (ChromeClient custom view).
        customView?.let { view ->
            AndroidView(
                // AndroidView's factory receives a Context, not a container —
                // Compose interop attaches the RETURNED view to its own holder.
                // So: detach the custom view from any previous parent, give it
                // match-parent params, and return it.
                factory = {
                    (view.parent as? ViewGroup)?.removeView(view)
                    view.layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    view
                },
                modifier = Modifier.fillMaxSize().background(Color.Black),
            )
        }
    }
}
