package com.mavero.app.feature.detail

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
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay

/**
 * R7 — the DETAIL page's INLINE trailer (replaces the old
 * `Intent(vnd.youtube:)` hop into the YouTube app / browser).
 *
 * Plays INSIDE the hero's 16:9 area: a WebView showing the YouTube embed
 *   https://www.youtube.com/embed/<key>?autoplay=1&rel=0&playsinline=1
 * (same WebView pattern as the player's EmbedWebView — JS on, media without
 * a user gesture, mixed content never, external/off-site navigation blocked,
 * WebChromeClient fullscreen custom view).
 *
 * States: loading ("Loading trailer…"), error ("Trailer is unavailable right
 * now." + Retry — NO external-app fallback), ready. A ~20s blank timeout
 * also reports an error. System Back closes the trailer first (BackHandler
 * → onClose); leaving the page or toggling the pill OFF destroys the
 * WebView (stops audio) and the hero artwork is restored exactly as it was.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun DetailTrailerPlayer(
    trailerKey: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val lifecycleOwner = LocalLifecycleOwner.current

    var loadProgress by remember(trailerKey) { mutableIntStateOf(0) }
    var pageFinished by remember(trailerKey) { mutableStateOf(false) }
    var failed by remember(trailerKey) { mutableStateOf(false) }
    /** Retry → a new retryKey rebuilds the whole WebView from scratch. */
    var retryKey by remember(trailerKey) { mutableIntStateOf(0) }
    // The ChromeClient's fullscreen custom view, rendered as a top overlay.
    var customView by remember { mutableStateOf<View?>(null) }
    var customViewCallback by remember { mutableStateOf<WebChromeClient.CustomViewCallback?>(null) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    // System Back: hide the embed's fullscreen video first, else CLOSE the
    // trailer (never leaves the page while the trailer is open).
    BackHandler(enabled = true) {
        val view = customView
        if (view != null) {
            customView = null
            customViewCallback?.onCustomViewHidden()
            customViewCallback = null
        } else {
            onClose()
        }
    }

    // A totally blank page at ~20s is a failure too (Retry, no app fallback).
    LaunchedEffect(trailerKey, retryKey) {
        delay(20_000)
        if (!pageFinished && loadProgress == 0 && !failed) failed = true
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

    // Destroy the WebView when the trailer closes or the page is left —
    // stops playback/audio and frees the view (task contract).
    DisposableEffect(trailerKey, retryKey) {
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
        key(retryKey) {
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
                        // Autoplay the embed as soon as the pill is tapped.
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.allowFileAccess = false
                        settings.allowContentAccess = false
                        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                        settings.useWideViewPort = true
                        settings.loadWithOverviewMode = true
                        settings.builtInZoomControls = false
                        settings.displayZoomControls = false
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                // Stay on the embed; block external schemes and
                                // any off-site http(s) hop — NO app fallback.
                                val scheme = request.url.scheme?.lowercase()
                                if (scheme != "http" && scheme != "https") return true
                                val host = view.url?.let { runCatching { java.net.URI(it).host }.getOrNull() }
                                val nextHost = request.url.host
                                return host != null && nextHost != null && host != nextHost
                            }

                            override fun onPageFinished(view: WebView, url: String?) {
                                pageFinished = true
                            }

                            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                                // Only MAIN-frame failures count — subresource
                                // 404s are routine on YouTube pages.
                                if (request.isForMainFrame) failed = true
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
                        loadUrl("https://www.youtube.com/embed/$trailerKey?autoplay=1&rel=0&playsinline=1")
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
        }

        // Fullscreen video inside the embed (ChromeClient custom view).
        customView?.let { view ->
            AndroidView(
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

        // Loading — until the page finishes (or errors).
        if (!failed && !pageFinished && customView == null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 16.dp),
            ) {
                CircularProgressIndicator(
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.size(10.dp))
                Text(
                    "Loading trailer…",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }

        // Error — Retry rebuilds the WebView; there is NO external fallback.
        if (failed && customView == null) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 20.dp),
            ) {
                Text(
                    "Trailer is unavailable right now.",
                    color = MaterialTheme.colorScheme.onSurface,
                    style = MaterialTheme.typography.bodyMedium,
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    "Retry",
                    color = MaterialTheme.colorScheme.onPrimary,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(MaterialTheme.colorScheme.primary)
                        .clickable {
                            // Fresh load state + a rebuilt WebView.
                            loadProgress = 0
                            pageFinished = false
                            failed = false
                            retryKey += 1
                        }
                        .padding(horizontal = 18.dp, vertical = 9.dp),
                )
            }
        }
    }
}
