package com.mavero.app.di

import javax.inject.Qualifier

/** Marks the PROCESS-WIDE coroutine scope (lives as long as the app does). */
@Qualifier
@Retention(AnnotationRetention.BINARY)
annotation class ApplicationScope
