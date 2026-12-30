plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

// The Hilt Gradle plugin is required for @AndroidEntryPoint/@HiltAndroidApp
// bytecode transforms. Kotlin is pinned to 2.4.21 because Hilt 2.61's
// kotlin-metadata-jvm reader cannot read newer (2.5.0) metadata — see the
// note in the root build.gradle.kts.

android {
    namespace = "com.mavero.app"
    // compileSdk 37.2 (not 36/37.0): every current-stable library generation
    // (Compose 1.13/1.5 BOM, navigation 2.10, lifecycle 2.11, hilt-navigation-compose
    // 1.4, Coil 3.7, okhttp 5.5) ships AAR metadata that requires compiling
    // against API 37.1+. Minor API levels need the compileSdkMinor DSL
    // (platforms;android-37.2). targetSdk stays 36 and minSdk stays 30 as specified.
    compileSdk = 37
    compileSdkMinor = 2

    defaultConfig {
        applicationId = "com.mavero.app"
        minSdk = 30
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

// Built-in Kotlin (AGP 9): jvmTarget defaults to compileOptions.targetCompatibility,
// so no explicit kotlin { compilerOptions { jvmTarget } } block is needed.

dependencies {
    // Jetpack Compose
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    debugImplementation(libs.androidx.compose.ui.tooling)

    // Activity / navigation / lifecycle
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)

    // Hilt
    implementation(libs.hilt.android)
    ksp(libs.hilt.android.compiler)
    implementation(libs.androidx.hilt.navigation.compose)

    // Network (Retrofit + OkHttp + kotlinx-serialization)
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization.converter)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging.interceptor)
    implementation(libs.kotlinx.serialization.json)

    // Image loading
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)

    // Media3 (ExoPlayer) — dependencies declared now, player screen lands later
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    implementation(libs.media3.exoplayer.dash)
    implementation(libs.media3.ui)
    implementation(libs.media3.session)

    // Preferences
    implementation(libs.androidx.datastore.preferences)

    // Supabase Kotlin SDK (+ Ktor engine used by the SDK on Android)
    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth.kt)
    implementation(libs.supabase.postgrest.kt)
    implementation(libs.ktor.client.android)

    // XML Material library (manifest theme parent only)
    implementation(libs.material)
}
