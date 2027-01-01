package com.mavero.app

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import com.mavero.app.data.content.ContentRepository
import com.mavero.app.data.content.DiscoverRepository
import com.mavero.app.data.library.LibrarySyncController
import dagger.hilt.android.HiltAndroidApp
import javax.inject.Inject

/**
 * Application entry point. Hilt generates the dependency graph for this class;
 * the [com.mavero.app.di.AppModule] contributes the bindings.
 *
 * R5.3 (POLISH) — this class also implements Coil's
 * [SingletonImageLoader.Factory] so EVERY AsyncImage in the app uses the ONE
 * configured loader (25 % memory cache, 100 MB disk cache, no crossfade) —
 * see [com.mavero.app.di.AppModule.imageLoader].
 *
 * R5.2 (POLISH) — [warmUpAfterFirstFrame] is called once AFTER the first
 * screen is drawn (from the root composable), prefetching Upcoming page 1 +
 * Discover page 1 for the default type (both WRITE-THROUGH the catalog cache,
 * so the next tab switch paints instantly). Streams/player data is NEVER
 * prefetched.
 *
 * R4.3 (POLISH) — injecting [LibrarySyncController] starts its process-wide
 * session collector: a sign-in (or an already-signed-in app start) runs the
 * library pull → merge → push cycle once, silently.
 */
@HiltAndroidApp
class MaveroApplication : Application(), SingletonImageLoader.Factory {

    @Inject lateinit var imageLoader: ImageLoader
    @Inject lateinit var librarySyncController: LibrarySyncController
    @Inject lateinit var contentRepository: ContentRepository
    @Inject lateinit var discoverRepository: DiscoverRepository

    override fun onCreate() {
        super.onCreate()
    }

    /** R5.3 — every AsyncImage resolves its loader through this factory. */
    override fun newImageLoader(context: PlatformContext): ImageLoader = imageLoader

    /**
     * R5.2 — fire-and-forget background warm-up. Safe to call repeatedly;
     * every failure is swallowed (a warm-up must never surface an error).
     */
    fun warmUpAfterFirstFrame() {
        contentRepository.warmUpCaches()
        discoverRepository.warmUpCaches()
    }
}
