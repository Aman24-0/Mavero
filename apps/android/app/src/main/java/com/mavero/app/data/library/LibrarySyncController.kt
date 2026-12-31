package com.mavero.app.data.library

import com.mavero.app.data.auth.AuthRepository
import com.mavero.app.di.ApplicationScope
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * R4.3 (POLISH) — the sign-in sync trigger.
 *
 * Collects the Supabase session status for the WHOLE process lifetime: the
 * moment a session becomes Authenticated (user signed in on the Sign-in
 * screen, or the app started already signed in) it runs the pull → merge →
 * push cycle ONCE per authentication. Sign-out keeps the local library and
 * simply stops syncing (the collector only reacts to Authenticated).
 *
 * Failures are silent — [LibraryRepository.syncWithCloud] swallows every
 * error, so a flaky network never blocks the UI.
 */
@Singleton
class LibrarySyncController @Inject constructor(
    private val libraryRepository: LibraryRepository,
    authRepository: AuthRepository,
    @ApplicationScope appScope: CoroutineScope,
) {

    init {
        appScope.launch {
            authRepository.sessionStatus.collectLatest { status ->
                if (status is io.github.jan.supabase.auth.status.SessionStatus.Authenticated) {
                    libraryRepository.syncWithCloud()
                }
            }
        }
    }
}
