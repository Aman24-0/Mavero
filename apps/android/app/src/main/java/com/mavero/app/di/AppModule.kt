package com.mavero.app.di

import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/**
 * Phase 0 placeholder Hilt module. Network (Retrofit/OkHttp), Supabase and
 * DataStore providers are contributed here in later tasks.
 */
@Module
@InstallIn(SingletonComponent::class)
object AppModule
