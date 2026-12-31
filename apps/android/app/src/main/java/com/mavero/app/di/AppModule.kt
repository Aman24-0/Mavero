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
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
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
    fun okHttpClient(authRepository: AuthRepository): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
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
}
