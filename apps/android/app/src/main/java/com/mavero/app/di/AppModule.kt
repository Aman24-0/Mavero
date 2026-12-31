package com.mavero.app.di

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStore
import com.mavero.app.BuildConfig
import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.data.auth.SupabaseClientProvider
import com.mavero.app.data.network.AuthInterceptor
import com.mavero.app.data.network.MaveroApi
import com.mavero.app.data.network.TokenAuthenticator
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import io.github.jan.supabase.SupabaseClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.serialization.json.Json
import coil3.ImageLoader
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import okhttp3.Cache
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import okio.Path.Companion.toPath
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.io.File
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

private val Context.maveroDataStore: DataStore<Preferences> by preferencesDataStore(name = "mavero_settings")

/**
 * ANDROID PHASE 1 — the full singleton graph: DataStore, Supabase client,
 * OkHttp/Retrofit with the bearer-token interceptor, and the API service.
 */
@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    @Provides
    @Singleton
    fun dataStore(@ApplicationContext context: Context): DataStore<Preferences> = context.maveroDataStore

    /**
     * R5.2 — the process-wide scope the app-start warm-up and the library
     * sync controller run on (they must outlive any screen's ViewModel).
     */
    @Provides
    @Singleton
    @ApplicationScope
    fun applicationScope(): CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @Provides
    @Singleton
    fun json(): Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
        // Null-valued optional fields (season/episode/isAnime on progress
        // records) are OMITTED — the server validator requires their absence
        // for movies.
        explicitNulls = false
        encodeDefaults = false
    }

    @Provides
    @Singleton
    fun supabaseClient(provider: SupabaseClientProvider): SupabaseClient = provider.client

    @Provides
    @Singleton
    fun okHttpClient(@ApplicationContext context: Context, authRepository: AuthRepository): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            // R5.1 (POLISH) — a 15 MB HTTP DISK CACHE. The catalog endpoints
            // (discover / upcoming) already answer with
            // "public, max-age=30, s-maxage=240, stale-while-revalidate=600"
            // (apps/web/src/lib/server/http/cache-headers.ts), so OkHttp
            // honours the freshness window for repeat app opens; the APP-LEVEL
            // CatalogCache (data/cache/CatalogCache.kt) carries the longer
            // stale-while-revalidate display copy on top of this. Auth-scoped
            // endpoints (/api/account/*) answer no-store — the cache never
            // stores them. Never overridden with no-cache.
            .cache(Cache(File(context.cacheDir, "http"), HTTP_CACHE_BYTES))
            .addInterceptor(AuthInterceptor(authRepository))
            .authenticator(TokenAuthenticator(authRepository))
        // Debug logging ONLY in debug builds (never log requests in release).
        if (BuildConfig.DEBUG) {
            builder.addInterceptor(
                HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC }
            )
        }
        return builder.build()
    }

    /**
     * R5.3 (POLISH) — the ONE Coil image loader for the whole app, wired as
     * the singleton loader via [com.mavero.app.MaveroApplication.newImageLoader]:
     *  - memory cache 25 % of the app heap;
     *  - disk cache 100 MB in cacheDir/image_cache (posters survive restarts);
     *  - no crossfade — Coil 3 has NO default transition, and the shimmer
     *    placeholder (MaveroImage) owns the loading visual anyway, so nothing
     *    to configure here;
     *  - cards request the DTO's posterSmall/posterTiny variants (see
     *    MediaCardData) so a 116 dp card never decodes a full-size poster.
     */
    @Provides
    @Singleton
    fun imageLoader(@ApplicationContext context: Context): ImageLoader =
        ImageLoader.Builder(context)
            .memoryCache {
                MemoryCache.Builder()
                    .maxSizePercent(context, 0.25)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(context.cacheDir.resolve("image_cache").absolutePath.toPath())
                    .maxSizeBytes(IMAGE_DISK_CACHE_BYTES)
                    .build()
            }
            .build()

    @Provides
    @Singleton
    fun retrofit(client: OkHttpClient, json: Json): Retrofit = Retrofit.Builder()
        .baseUrl(BuildConfig.MAVERO_API_BASE_URL)
        .client(client)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()

    @Provides
    @Singleton
    fun maveroApi(retrofit: Retrofit): MaveroApi = retrofit.create(MaveroApi::class.java)

    private const val HTTP_CACHE_BYTES = 15L * 1024 * 1024
    private const val IMAGE_DISK_CACHE_BYTES = 100L * 1024 * 1024
}
