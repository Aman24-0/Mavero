package com.mavero.app

import android.app.Application
import dagger.hilt.android.HiltAndroidApp

/**
 * Application entry point. Hilt generates the dependency graph for this class;
 * the [com.mavero.app.di.AppModule] contributes bindings in later phases.
 */
@HiltAndroidApp
class MaveroApplication : Application()
