// Root build file of the Mavero Android app (Phase 0 skeleton).
//
// AGP 9 ships BUILT-IN Kotlin support: the org.jetbrains.kotlin.android
// plugin is NOT applied anywhere. The Compose compiler plugin and the
// kotlinx-serialization plugin are declared with an explicit Kotlin version
// (>= 2.2.10), which makes Gradle align the built-in Kotlin Gradle plugin
// to that same version automatically.
// Kotlin version note (see gradle/libs.versions.toml): Hilt 2.61 reads Kotlin
// class metadata with a kotlin-metadata-jvm reader that supports metadata up to
// 2.4.0, so the project pins the newest Kotlin release whose metadata Hilt can
// still read (2.4.21 emits metadata 2.4.0). Bump both together once Hilt ships
// a reader for newer metadata.

plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.hilt) apply false
}
