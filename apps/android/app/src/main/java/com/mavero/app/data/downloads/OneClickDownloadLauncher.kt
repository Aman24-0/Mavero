package com.mavero.app.data.downloads

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * ANDROID PHASE 3 (Part D) — the system DownloadManager bridge for One Click
 * downloads. Deliberately minimal per the task contract: NO queue UI, NO
 * resume management — the system DownloadManager owns the notification and
 * the progress; the app only enqueues.
 *
 * Destination: the app's external Downloads folder
 * (Android/data/<pkg>/files/Download/) — no storage permission needed, and
 * the system notification surfaces progress. The file URL comes from
 * GET /api/downloader/oneclick/resolve (the server reads one redirect byte —
 * the file itself is fetched DIRECTLY by DownloadManager, never proxied
 * through Mavero).
 */
@Singleton
class OneClickDownloadLauncher @Inject constructor(
    @ApplicationContext private val appContext: Context,
) {

    /**
     * Enqueues one download.
     *
     * @param fileUrl   the RESOLVED direct URL (never the /get?t=… page).
     * @param filename  the resolved filename — sanitized to a single path
     *                  segment before use.
     * @param title     notification title, "<Title> · <quality>" per contract.
     * @return the DownloadManager id (for status queries — unused for now).
     */
    fun enqueue(fileUrl: String, filename: String, title: String): Result<Long> = runCatching {
        val safeName = filename
            .replace(Regex("[/\\\\]"), "_")
            .replace(Regex("[\\x00-\\x1f]"), "")
            .trim()
            .ifBlank { "mavero-download" }
        val request = DownloadManager.Request(Uri.parse(fileUrl))
            .setTitle(title)
            .setDescription(safeName)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_DOWNLOADS, safeName)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(false)
        val manager = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        manager.enqueue(request)
    }
}
