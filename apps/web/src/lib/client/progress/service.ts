import { getFavorite, getLocalProgressState, getProgress, listFavorites, listProgress, putFavorite, putProgress, removeFavorite, removeProgress } from './database';
import { clampTime, completionFor, favoriteKey, normalizeWatchlistStatus, progressKey, type CloudProgressRecord, type ContentSnapshot, type FavoriteRecord, type LocalContentType, type PlaybackContext, type SaveProgressInput, type WatchProgressRecord, type WatchlistStatus } from './types';
import { listFavoriteDeletions, removeFavoriteDeletion, putFavoriteDeletion } from './database';
import { continueWatchingRecords, mergeProgress } from '../../shared/progress-merge';

export { mergeProgress } from '../../shared/progress-merge';

// BUG #8 fix: completion is now explicit-only (no implicit percentage).
// This constant is kept for backward compatibility but is no longer used
// by completionFor() — completion is ONLY from an explicit 'ended' event.
// @deprecated use explicit completion semantics instead.
export const COMPLETION_THRESHOLD = 1.0;
export const DEFAULT_FLUSH_INTERVAL = 12_000;

export async function saveProgress(input: SaveProgressInput): Promise<WatchProgressRecord> {
  const now = input.now ?? Date.now();
  const safe = clampTime(input.currentTime, input.duration ?? 0);
  // Cross-device conflict resolution: compute positionUpdatedAt.
  //
  // The caller may pass an explicit positionUpdatedAt (the ProgressWriter
  // does this — it tracks whether the current flush advanced the position
  // or is a runtime-only update). When the caller does NOT pass one, we
  // compute it conservatively: a saveProgress call with currentTime > 0
  // is treated as a position-advancing update (stamp `now`); a call with
  // currentTime === 0 is treated as a non-position update (stamp 0 so
  // mergeProgress falls back to updatedAt for backward compat).
  //
  // The ProgressWriter always passes an explicit positionUpdatedAt, so
  // this fallback path only affects direct saveProgress callers (tests,
  // the markLatestEpisode helper, etc.).
  const positionUpdatedAt = input.positionUpdatedAt ?? (safe.currentTime > 0 ? now : 0);
  const record: WatchProgressRecord = {
    key: progressKey(input),
    contentType: input.contentType,
    contentId: input.contentId,
    season: input.season,
    episode: input.episode,
    episodeTitle: input.episodeTitle,
    currentTime: safe.currentTime,
    duration: safe.duration,
    completionState: completionFor(safe.currentTime, safe.duration, input.completed),
    selectedSourceId: input.selectedSourceId,
    sourceRuntimes: input.sourceRuntimes,
    snapshot: input.snapshot,
    lastWatchedAt: now,
    updatedAt: now,
    positionUpdatedAt
  };
  return putProgress(record);
}

/**
 * P3: Marks an episode as the latest resume target by upserting a
 * progress record with the correct season/episode + updatedAt=now.
 *
 * If the episode already has a progress record: preserves currentTime,
 * duration, sourceRuntimes, completionState, snapshot — only updates
 * updatedAt/lastWatchedAt to make it the latest.
 *
 * If the episode has NO progress record: creates a new in_progress
 * record with currentTime=0, duration=0.
 *
 * Does NOT delete the old episode's progress record. The old episode
 * remains stored for future manual resume.
 *
 * Used by SeasonEpisodes before navigating to the watch route, so the
 * episode selection is persisted BEFORE the component is destroyed.
 */
export async function markEpisodeAsResumeTarget(
  context: PlaybackContext,
  snapshot: ContentSnapshot,
  now: number = Date.now(),
): Promise<void> {
  const existing = await getProgress(context);
  if (existing) {
    // Episode already has a record — just bump updatedAt/lastWatchedAt
    // to make it the latest resume target. Preserve all other fields,
    // INCLUDING positionUpdatedAt (this is a metadata-only update that
    // does NOT advance the playback position, so positionUpdatedAt must
    // NOT be stamped to `now` — otherwise a stale-position record would
    // look fresher than a real-position record from another device).
    const updated: WatchProgressRecord = {
      ...existing,
      lastWatchedAt: now,
      updatedAt: now,
      positionUpdatedAt: existing.positionUpdatedAt ?? 0,
    };
    await putProgress(updated);
  } else {
    // No record for this episode — create a zero-progress stub.
    // positionUpdatedAt = 0 because no playback position has been
    // established yet (currentTime = 0). mergeProgress will fall back
    // to updatedAt for this record.
    const record: WatchProgressRecord = {
      key: progressKey(context),
      contentType: context.contentType,
      contentId: context.contentId,
      season: context.season,
      episode: context.episode,
      currentTime: 0,
      duration: 0,
      completionState: 'in_progress',
      snapshot,
      lastWatchedAt: now,
      updatedAt: now,
      positionUpdatedAt: 0,
    };
    await putProgress(record);
  }
}

export async function getResumeProgress(context: PlaybackContext) {
  const record = await getProgress(context);
  if (!record) return { record: undefined, resumeTime: 0 };
  // FIX 3d: do NOT zero the resume position for a tail-completed record.
  // completionFor now marks a record 'completed' when ≤ COMPLETION_TAIL_SECONDS
  // remain (so Continue Watching advances/drops it), but the user may have
  // paused inside that window — re-opening the episode must still resume where
  // they were, not restart from 0. Only a record watched TRULY to the end
  // (currentTime ≥ duration) restarts; a tail-completed record with time left
  // resumes at its position. This keeps resume working until the very end.
  const watchedToEnd = record.duration > 0 && record.currentTime >= record.duration;
  return { record, resumeTime: record.completionState === 'completed' && watchedToEnd ? 0 : record.currentTime };
}

export async function getContinueWatching() {
  // Round 56 (H4) — the LOCAL derivation applies the SAME deletion filter as
  // the cloud path (cloud.ts's Phase 20 tombstone filter): a watch-progress
  // record whose favourite carries an active deletion tombstone is never
  // returned. Discover paints these records FIRST (local-first, before the
  // cloud sync converges) and the cloud path already filters them — without
  // the same filter here, a title removed from My List painted from local
  // storage and vanished a moment later when the sync landed (a 1–2s flash).
  // The tombstone ALSO suppresses the favourite itself (the same suppression
  // mergeFavorites applies on the cloud path), so a tombstoned favourite can
  // never come back through the synthetic "watching" entries either. The
  // stored watch progress itself is NOT deleted — the tombstone only hides
  // it from the rail, and a re-favourite (which clears the tombstone via
  // saveFavorite) resurrects the position. Same service exports, same
  // canonical records — no parallel store.
  const [progress, favorites, deletions] = await Promise.all([listProgress(), listFavorites(), listFavoriteDeletions()]);
  if (deletions.length === 0) return continueWatchingRecords(progress, favorites);
  const deletedKeys = new Set(deletions.map((record) => record.key));
  const visibleProgress = progress.filter((record) => !deletedKeys.has(favoriteKey(record.contentType, record.contentId)));
  const visibleFavorites = favorites.filter((record) => !deletedKeys.has(record.key));
  return continueWatchingRecords(visibleProgress, visibleFavorites);
}

export async function getLocalProgressRecords() {
  return listProgress();
}

export async function getRecentlyWatched(limit = 20) {
  return (await listProgress()).slice(0, limit);
}

export async function deleteProgress(context: PlaybackContext) {
  return removeProgress(context);
}

// ============================================================
// Deep-audit Section 4 — CANONICAL FAVORITE IDENTITY.
//
// An anime series is ONE internal identity ('anime') regardless of which
// surface wrote the favorite: rails/heroes pass type='series' (the TMDB
// classification) while the /anime-series/{id} detail page passes
// type='anime'. Storing both produced duplicate My List entries and a
// heart state that flipped between surfaces.
//
// Convergence strategy (read-time dedupe lives in progress-merge.ts's
// mergeFavorites):
//   1. WRITE-TIME normalization — saveFavorite stores an anime-flagged
//      series favorite under the 'anime' key. New records converge
//      immediately.
//   2. FAMILY-AWARE reads/removals — getFavoriteStatus / isFavorite /
//      removeFavoriteFromMyList consult BOTH family keys ('series:X' and
//      'anime:X' for series inputs) so existing legacy records stay
//      visible and removable. No destructive migration.
// ============================================================

function canonicalFavoriteType(contentType: LocalContentType, snapshot?: ContentSnapshot): LocalContentType {
  if (contentType === 'series' && snapshot?.isAnime === true && snapshot.animeFormat !== 'movie') return 'anime';
  return contentType;
}

/** The family keys to consult for a series-like favorite (legacy + canonical). */
function favoriteIdentityCandidates(contentType: LocalContentType, contentId: string): Array<{ contentType: LocalContentType; contentId: string }> {
  if (contentType === 'series') {
    return [
      { contentType: 'series', contentId },
      { contentType: 'anime', contentId },
    ];
  }
  if (contentType === 'anime') {
    return [
      { contentType: 'anime', contentId },
      { contentType: 'series', contentId },
    ];
  }
  return [{ contentType, contentId }];
}

export async function saveFavorite(contentType: LocalContentType, contentId: string, snapshot: ContentSnapshot, now = Date.now(), status: WatchlistStatus = 'planned'): Promise<FavoriteRecord> {
  const canonicalType = canonicalFavoriteType(contentType, snapshot);
  // Family-aware existence lookup — preserves createdAt across the
  // legacy→canonical key migration instead of resetting it.
  let existing: FavoriteRecord | undefined;
  for (const candidate of favoriteIdentityCandidates(canonicalType, contentId)) {
    const found = await getFavorite(candidate.contentType, candidate.contentId);
    if (found) { existing = found; break; }
  }
  // Clear deletion tombstones for the WHOLE family — a saved favorite is
  // newer than any previous removal of the same title.
  for (const candidate of favoriteIdentityCandidates(canonicalType, contentId)) {
    await removeFavoriteDeletion(candidate.contentType, candidate.contentId);
  }
  // Migrate: when the canonical key differs from the requested one (an
  // anime-flagged series favorited as 'series'), remove the legacy record
  // so the title exists under exactly ONE key going forward.
  if (canonicalType !== contentType) {
    await removeFavorite(contentType, contentId);
  }
  return putFavorite({ key: favoriteKey(canonicalType, contentId), contentType: canonicalType, contentId, snapshot, status: normalizeWatchlistStatus(status), createdAt: existing?.createdAt ?? now, updatedAt: now });
}

export async function setFavoriteStatus(contentType: LocalContentType, contentId: string, snapshot: ContentSnapshot, status: WatchlistStatus, now = Date.now()) {
  return saveFavorite(contentType, contentId, snapshot, now, status);
}

export async function toggleFavorite(contentType: LocalContentType, contentId: string, snapshot: ContentSnapshot) {
  const existing = await getFavorite(contentType, contentId);
  if (existing) {
    await removeFavoriteFromMyList(contentType, contentId);
    return { saved: false, status: undefined };
  }
  const record = await saveFavorite(contentType, contentId, snapshot);
  return { saved: true, status: record.status };
}

export async function getFavoritesByStatus(status?: WatchlistStatus) {
  const records = await listFavorites();
  return status ? records.filter((record) => normalizeWatchlistStatus(record.status) === status) : records;
}

export async function promoteProgressToWatching(progressRecords: WatchProgressRecord[]) {
  const [favorites, deletions] = await Promise.all([listFavorites(), listFavoriteDeletions()]);
  const deletedKeys = new Set(deletions.map((record) => record.key));
  const byKey = new Map<string, FavoriteRecord>();
  for (const record of favorites) byKey.set(record.key, { ...record, status: normalizeWatchlistStatus(record.status) });
  const inProgress = progressRecords.filter((record) => record.completionState !== 'completed' && record.currentTime > 0);
  for (const progress of inProgress) {
    const key = favoriteKey(progress.contentType, progress.contentId);
    if (deletedKeys.has(key)) continue;
    const existing = byKey.get(key);
    if (existing && normalizeWatchlistStatus(existing.status) === 'completed') {
      // 2026-12-28 — a completed favorite is only kept while no NEW episode
      // has been watched since: a series that was (wrongly) marked completed
      // while an episode is in progress flips back to 'watching'. A title
      // the user marked completed and has not re-watched stays completed.
      if (!(progress.lastWatchedAt > existing.updatedAt)) continue;
    }
    if (existing && normalizeWatchlistStatus(existing.status) === 'watching') continue;
    const saved = await saveFavorite(progress.contentType, progress.contentId, progress.snapshot, Date.now(), 'watching');
    byKey.set(key, saved);
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getLocalFavorites() {
  return listFavorites();
}

export async function isFavorite(contentType: LocalContentType, contentId: string) {
  return Boolean(await getFavoriteStatus(contentType, contentId));
}

export async function getFavoriteStatus(contentType: LocalContentType, contentId: string): Promise<WatchlistStatus | null> {
  // Family-aware: an anime series favorited from either surface (legacy
  // 'series:' key or canonical 'anime:' key) reports the same status, so
  // the heart state no longer flips between /tv-show/ and /anime-series/.
  for (const candidate of favoriteIdentityCandidates(contentType, contentId)) {
    const record = await getFavorite(candidate.contentType, candidate.contentId);
    if (record) return normalizeWatchlistStatus(record.status);
  }
  return null;
}

export async function removeFavoriteFromMyList(contentType: LocalContentType, contentId: string, deletedAt = Date.now()) {
  const key = favoriteKey(contentType, contentId);
  // Deep-audit Section 4: the removal is FAMILY-WIDE. The same anime show
  // may exist under the legacy 'series:' key AND the canonical 'anime:'
  // key (plus progress in both families) — removing from one surface must
  // remove both, or the un-removed legacy key would resurrect the entry
  // on the next sync/render.
  const identity = favoriteIdentityCandidates(contentType, contentId);
  // Phase 9 fix (race-safe): invalidate any active writer for this title BEFORE
  // deleting progress, AND drain any in-flight flush before deleting. This
  // guarantees that a pending/queued/in-flight flush cannot recreate the
  // deleted record.
  //
  // Step 1: invalidateWritersForContent() bumps the per-title generation
  //   token and disposes every active writer for this title. From this point
  //   on, any writer callback (queued setTimeout, pause, complete, update,
  //   updateRuntime, flush) will see disposed=true and return immediately
  //   without persisting.
  for (const candidate of identity) invalidateWritersForContent(candidate.contentType, candidate.contentId);
  // Step 2: drain in-flight persistence. Any flush() that already passed the
  //   disposed check and is currently awaiting saveProgress() will finish
  //   its post-check (which sees the bumped generation and undoes its write
  //   via removeProgress). We MUST wait for these to settle before deleting
  //   progress, otherwise the in-flight put transaction would commit AFTER
  //   deleteAllProgressForContent and recreate the deleted record.
  await Promise.all(identity.map((candidate) => drainPendingWritesForContent(candidate.contentType, candidate.contentId)));
  // Step 3: delete ALL watch progress for this title (every season:episode
  //   AND every family key) so it disappears from Continue Watching immediately.
  for (const candidate of identity) await deleteAllProgressForContent(candidate.contentType, candidate.contentId);
  for (const candidate of identity) await removeFavorite(candidate.contentType, candidate.contentId);
  await putFavoriteDeletion({ key, contentType, contentId, deletedAt });
}

/**
 * Phase 9 fix: Delete ALL watch progress records for a given content title.
 * For movies, this deletes the single movie progress record.
 * For series/anime, this deletes ALL episode progress records belonging to
 * the specified contentId (every season:episode combination).
 */
export async function deleteAllProgressForContent(contentType: LocalContentType, contentId: string) {
  const allProgress = await listProgress();
  const toDelete = allProgress.filter((record) => record.contentType === contentType && record.contentId === contentId);
  await Promise.all(toDelete.map((record) => removeProgress(record)));
}

// ============================================================
// Phase 9 fix (race-safe): Title-level writer invalidation registry.
//
// PREVIOUS BUG: activeWriters stored only `{ dispose }` and
// unregisterWriter() blindly called `activeWriters.delete(key)`. When
// writer A was replaced by writer B for the same title, A's late
// dispose() (e.g. from component unmount) would delete the registry
// entry that now belonged to B. After that, removeFavoriteFromMyList()
// could not find B to invalidate it, so B's pending flush recreated
// the deleted progress.
//
// FIX: each registry entry carries a unique identity `id` (Symbol) and
// the per-title `generation` token at the time it was registered.
//
//   - unregisterWriter(key, writerId) only deletes the entry if its id
//     still equals writerId. An old writer can NEVER unregister a newer
//     writer.
//
//   - invalidateWritersForContent() bumps the per-title generation
//     BEFORE disposing. Every flush captures its generation token
//     before awaiting saveProgress(); after the await it re-checks the
//     title generation. If the title was invalidated during the await
//     (delete-wins semantics), the flush undoes its just-completed
//     putProgress via removeProgress.
//
//   - drainPendingWritesForContent() awaits all in-flight flushes for
//     the title so removeFavoriteFromMyList() can deterministically
//     delete progress AFTER every stale write has settled.
// ============================================================

type ActiveWriterEntry = {
  id: symbol;
  dispose: () => void;
};

const activeWriters = new Map<string, ActiveWriterEntry>();
const titleGenerations = new Map<string, number>();
const activeTitleFlushes = new Map<string, Set<Promise<unknown>>>();

function writerRegistryKey(contentType: string, contentId: string): string {
  return `${contentType}:${contentId}`;
}

function getTitleGeneration(key: string): number {
  return titleGenerations.get(key) ?? 0;
}

function bumpTitleGeneration(key: string): number {
  const next = (titleGenerations.get(key) ?? 0) + 1;
  titleGenerations.set(key, next);
  return next;
}

function registerWriter(contentType: string, contentId: string, dispose: () => void): { id: symbol; generation: number } {
  const key = writerRegistryKey(contentType, contentId);
  // If a previous writer for the same title exists, dispose it first.
  // This only runs the OLD writer's dispose closure (sets disposed=true,
  // clears its timer + latest). It does NOT touch the registry entry
  // beyond overwriting it below.
  const existing = activeWriters.get(key);
  if (existing) { try { existing.dispose(); } catch { /* already disposed */ } }
  const id = Symbol('progress-writer');
  // Capture the current title generation. The writer's flush() will use
  // this token to detect that the title was invalidated while it was
  // awaiting saveProgress().
  const generation = getTitleGeneration(key);
  activeWriters.set(key, { id, dispose });
  return { id, generation };
}

/**
 * Identity-safe unregister: only deletes the registry entry if its id
 * still matches `writerId`. If a newer writer has replaced this one
 * (same title, different id), this call is a no-op so the newer writer
 * remains reachable by invalidateWritersForContent().
 */
function unregisterWriter(contentType: string, contentId: string, writerId: symbol) {
  const key = writerRegistryKey(contentType, contentId);
  const entry = activeWriters.get(key);
  if (entry && entry.id === writerId) {
    activeWriters.delete(key);
  }
  // else: a newer writer replaced this one. Leave the registry entry
  // intact so removeFavoriteFromMyList() can still find and invalidate
  // the active writer.
}

/**
 * Phase 9 fix (race-safe): Invalidate and dispose ALL active writers for a
 * specific title. Called by removeFavoriteFromMyList() BEFORE deleting
 * progress records.
 *
 * This does TWO things, in this order:
 *   1. Bumps the per-title generation token. Any in-flight flush() that
 *      has already passed its `disposed` check and is awaiting
 *      saveProgress() will, on resolution, see that its captured
 *      generation no longer matches the title's current generation and
 *      will undo its write via removeProgress().
 *   2. Disposes every active writer for the title (sets disposed=true,
 *      clears the setTimeout timer, clears `latest`). Any subsequent
 *      callback (queued setTimeout, pause, complete, update,
 *      updateRuntime, flush) is a no-op from this point on.
 */
export function invalidateWritersForContent(contentType: string, contentId: string) {
  const key = writerRegistryKey(contentType, contentId);
  bumpTitleGeneration(key);
  const entry = activeWriters.get(key);
  if (entry) {
    try { entry.dispose(); } catch { /* already disposed */ }
    activeWriters.delete(key);
  }
}

function trackFlush(contentType: string, contentId: string, promise: Promise<unknown>) {
  const key = writerRegistryKey(contentType, contentId);
  let set = activeTitleFlushes.get(key);
  if (!set) {
    set = new Set();
    activeTitleFlushes.set(key, set);
  }
  set.add(promise);
  // Auto-remove on settle so the set never grows unbounded.
  promise.then(
    () => {
      const current = activeTitleFlushes.get(key);
      if (current) { current.delete(promise); if (current.size === 0) activeTitleFlushes.delete(key); }
    },
    () => {
      const current = activeTitleFlushes.get(key);
      if (current) { current.delete(promise); if (current.size === 0) activeTitleFlushes.delete(key); }
    }
  );
}

/**
 * Await every in-flight flush() promise tracked for this title.
 * Used by removeFavoriteFromMyList() to guarantee that no stale
 * putProgress transaction can commit AFTER deleteAllProgressForContent()
 * and recreate the deleted record. Safe to call when there are no
 * pending flushes (returns immediately).
 */
async function drainPendingWritesForContent(contentType: string, contentId: string) {
  const key = writerRegistryKey(contentType, contentId);
  const set = activeTitleFlushes.get(key);
  if (!set || set.size === 0) return;
  // allSettled: a rejected flush must not abort the drain — we still
  // need deleteAllProgressForContent to run afterward.
  await Promise.allSettled([...set]);
}

export async function deleteFavorite(contentType: LocalContentType, contentId: string) {
  return removeFavoriteFromMyList(contentType, contentId);
}

// ============================================================
// My List management: batch helpers.
//
// These are thin orchestrators over the existing single-title
// primitives (`removeFavoriteFromMyList`, `saveFavorite`) so that all
// race-safety / tombstone / progress-deletion guarantees are reused
// unchanged — no second persistence architecture.
//
// `batchRemoveFromMyList` runs each removal sequentially. The
// underlying `removeFavoriteFromMyList` already awaits in-flight
// writer flushes and bumps the per-title generation token, so running
// them sequentially (rather than in parallel) avoids unnecessary
// contention on the IndexedDB transaction queue and makes partial-
// failure recovery simpler.
// ============================================================

export type FavoriteIdentity = { contentType: LocalContentType; contentId: string };

/**
 * Remove multiple favorites locally + persist tombstones for each.
 *
 * Reuses `removeFavoriteFromMyList` for each identity, which means:
 *   - active progress writers for each title are invalidated BEFORE
 *     the favorite is removed (delete-wins semantics),
 *   - in-flight flushes are drained so no stale putProgress can
 *     recreate a deleted record,
 *   - ALL watch_progress records for each title are deleted,
 *   - a favorite_deletions tombstone is written for each identity.
 *
 * Returns per-identity success/failure so the caller can report
 * partial results honestly without silently dropping failures.
 */
export async function batchRemoveFromMyList(items: FavoriteIdentity[]): Promise<{ succeeded: FavoriteIdentity[]; failed: { item: FavoriteIdentity; error: string }[] }> {
  const succeeded: FavoriteIdentity[] = [];
  const failed: { item: FavoriteIdentity; error: string }[] = [];
  for (const item of items) {
    try {
      await removeFavoriteFromMyList(item.contentType, item.contentId);
      succeeded.push(item);
    } catch (error) {
      failed.push({ item, error: error instanceof Error ? error.message : 'unknown' });
    }
  }
  return { succeeded, failed };
}

/**
 * Update the status of multiple favorites locally.
 *
 * Reuses `saveFavorite` for each identity so that:
 *   - createdAt is preserved (saveFavorite reads the existing record),
 *   - updatedAt is bumped to the current timestamp,
 *   - snapshot/content identity is preserved,
 *   - any prior favorite_deletions tombstone is cleared (the user is
 *     explicitly re-adding the title to a status).
 *
 * Returns per-identity success/failure. The caller should perform a
 * SINGLE cloud sync after the batch completes (not one sync per
 * item).
 */
export async function batchSetFavoriteStatus(items: FavoriteIdentity[], status: WatchlistStatus, now = Date.now()): Promise<{ succeeded: FavoriteIdentity[]; failed: { item: FavoriteIdentity; error: string }[] }> {
  const succeeded: FavoriteIdentity[] = [];
  const failed: { item: FavoriteIdentity; error: string }[] = [];
  // Pre-fetch the existing records so we can preserve their snapshot
  // exactly. listFavorites is one IndexedDB read; doing it once here
  // is cheaper than N getFavorite calls.
  const existing = await listFavorites();
  const byKey = new Map(existing.map((record) => [record.key, record]));
  for (const item of items) {
    try {
      const key = favoriteKey(item.contentType, item.contentId);
      const prior = byKey.get(key);
      // If the title isn't in My List anymore (race with another tab),
      // there is nothing to update — record as failed so the caller
      // can refresh and reconcile.
      if (!prior) {
        failed.push({ item, error: 'not-found' });
        continue;
      }
      // Preserve createdAt + snapshot from the prior record; bump updatedAt.
      await putFavorite({
        key,
        contentType: item.contentType,
        contentId: item.contentId,
        snapshot: prior.snapshot,
        status: normalizeWatchlistStatus(status),
        createdAt: prior.createdAt,
        updatedAt: now
      });
      succeeded.push(item);
    } catch (error) {
      failed.push({ item, error: error instanceof Error ? error.message : 'unknown' });
    }
  }
  return { succeeded, failed };
}

/** @deprecated Use removeFavoriteFromMyList. Kept as a safe compatibility alias; playback is never deleted. */
export async function deleteFavoriteAndProgress(contentType: LocalContentType, contentId: string) {
  return removeFavoriteFromMyList(contentType, contentId);
}

export async function getLocalPersistenceState() {
  return getLocalProgressState();
}

export function createProgressWriter(base: Omit<SaveProgressInput, 'currentTime' | 'duration'> & { initialCurrentTime?: number; initialDuration?: number; initialPositionUpdatedAt?: number }, flushInterval = DEFAULT_FLUSH_INTERVAL) {
  let latest: SaveProgressInput | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  // Phase 9: per-source runtime map. Accumulated across source switches.
  let sourceRuntimes: Record<string, { duration: number; updatedAt: number }> = base.sourceRuntimes ? { ...base.sourceRuntimes } : {};
  // Phase 9 fix: initialize knownCurrentTime from existing progress so
  // updateRuntime() never resets it to 0 over an existing resume position.
  let knownCurrentTime = Math.max(0, Number.isFinite(base.initialCurrentTime) ? (base.initialCurrentTime ?? 0) : 0);
  // Phase 20 fix: track the last known valid duration so that a later update()
  // call with duration=0/undefined cannot overwrite a previously received
  // valid duration. This is the root cause of the Viduki progress bug:
  // MEDIA_DATA arrives with a valid duration, but a subsequent update() call
  // (e.g., from a seeked event or a non-MEDIA_DATA timeupdate) passes
  // duration=0/undefined, which overwrites latest.duration, causing the
  // persisted record to have duration=0 → "Resume" with no progress bar.
  let lastKnownDuration = Math.max(0, Number.isFinite(base.initialDuration) ? (base.initialDuration ?? 0) : 0);
  // Cross-device conflict resolution: track whether the current pending
  // flush advanced the playback position (via update() or complete()) or
  // is a runtime-only update (via updateRuntime()). This flag controls
  // whether saveProgress stamps positionUpdatedAt = now (position
  // advanced) or preserves the existing positionUpdatedAt (runtime-only).
  //
  // Why this matters:
  //   A runtime-only update (provider emits duration but no progress)
  //   calls updateRuntime() which schedules a flush. Without this flag,
  //   the flush would stamp positionUpdatedAt = now via saveProgress's
  //   fallback, making a stale-position record look "fresher" than a
  //   real-position record from another device. This is the exact
  //   regression that caused Midsommar's position to drop from ~1h29m
  //   to ~28m — a runtime-only flush at 11:00 stamped updatedAt = now,
  //   and mergeProgress let that stale-position record overwrite the
  //   real-position record.
  let positionAdvanced = false;
  // Track the positionUpdatedAt from the existing record (if any) so
  // runtime-only flushes can preserve it instead of stamping `now`.
  // When the writer is created from an existing record (resume), this
  // is initialized to that record's positionUpdatedAt. When the writer
  // is created for a new title (no existing record), this stays 0 —
  // the first real update() will stamp `now` via positionAdvanced=true.
  let basePositionUpdatedAt = Math.max(0, Number.isFinite(base.initialPositionUpdatedAt) ? (base.initialPositionUpdatedAt ?? 0) : 0);

  // Phase 9 fix (race-safe): register this writer in the title-level
  // registry so removeFavoriteFromMyList() can invalidate it. The
  // registry gives us back:
  //   - writerId: unique Symbol identity token. Used by our public
  //     dispose() to identity-check before unregistering, so we can
  //     NEVER kick out a newer writer that replaced us.
  //   - writerGeneration: snapshot of the per-title generation token at
  //     registration time. Our flush() captures this BEFORE awaiting
  //     saveProgress(); if the title was invalidated during the await
  //     (generation bumped), the post-check undoes the just-completed
  //     putProgress via removeProgress. This closes the async in-flight
  //     race that the disposed-only check could not cover.
  const writerKey = writerRegistryKey(base.contentType, base.contentId);
  const { id: writerId, generation: writerGeneration } = registerWriter(base.contentType, base.contentId, () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    timer = undefined;
    latest = undefined;
  });

  const flush = async () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    // Phase 9 fix: disposed check prevents stale flushes (queued
    // setTimeout callback that fired before clearTimeout, or a writer
    // replaced by a newer writer) from persisting.
    if (disposed || !latest) return;
    // Cross-device conflict resolution: compute positionUpdatedAt for
    // this flush. If the position was advanced (update/complete), stamp
    // `now` — this is a real position update. If the position was NOT
    // advanced (runtime-only update via updateRuntime), preserve the
    // existing record's positionUpdatedAt so mergeProgress does NOT
    // treat this stale-position record as fresher than a real-position
    // record from another device.
    const now = Date.now();
    const positionUpdatedAt = positionAdvanced ? now : basePositionUpdatedAt;
    const next = { ...latest, sourceRuntimes: { ...sourceRuntimes }, positionUpdatedAt };
    latest = undefined;
    // Reset the positionAdvanced flag for the next flush cycle. A new
    // update() call before the next flush will set it back to true.
    positionAdvanced = false;
    // Phase 9 fix (race-safe): capture the title generation token
    // BEFORE awaiting saveProgress(). If removeFavoriteFromMyList()
    // invalidates the title during the await, the title's current
    // generation will no longer match this captured value, and the
    // post-check below will undo our write via removeProgress().
    const capturedGeneration = writerGeneration;
    // Track the in-flight promise so removeFavoriteFromMyList() can
    // deterministically drain it before deleting progress.
    const promise = (async () => {
      try {
        await saveProgress(next);
      } catch {
        // saveProgress itself failed; nothing to undo. Swallow so the
        // tracked promise resolves and the drain step in
        // removeFavoriteFromMyList is not blocked by a stale error.
        return;
      }
      // Post-check (delete-wins): if the title was invalidated while
      // we were awaiting saveProgress(), undo the write so we never
      // recreate a deleted progress record. This is the only line of
      // defense against the async in-flight race because the disposed
      // check at the top of flush() ran BEFORE the invalidation.
      if (capturedGeneration !== getTitleGeneration(writerKey)) {
        try {
          await removeProgress({ contentType: next.contentType, contentId: next.contentId, season: next.season, episode: next.episode });
        } catch { /* cleanup is best-effort; deleteAllProgressForContent will retry */ }
      }
    })();
    trackFlush(base.contentType, base.contentId, promise);
    return promise;
  };

  const schedule = () => {
    if (timer || disposed) return;
    timer = setTimeout(() => { void flush(); }, flushInterval);
  };

  // Return the writer object with dispose that also unregisters from the registry.
  const writer = {
    update(currentTime: number, duration?: number, completed = false) {
      if (disposed) return; // Phase 9 fix: no-op if invalidated.
      knownCurrentTime = currentTime;
      // Cross-device conflict resolution: a real progress update (from
      // a provider timeupdate/seeked event) advances the playback
      // position. Mark this flush as position-advancing so saveProgress
      // stamps positionUpdatedAt = now.
      positionAdvanced = true;
      // Phase 20 fix: preserve the last known valid duration. A later update()
      // call with duration=0/undefined must NOT overwrite a previously received
      // valid duration. This is the root cause of the Viduki progress bug.
      // Player UI V2 (Part 2, Phase 5): the guard must also reject Infinity
      // (live/unbounded media) — `duration > 0` alone admits Infinity, which
      // would poison lastKnownDuration and later zero out the record at the
      // save-time clamp. Only a FINITE positive duration is a VOD duration.
      const hasValidDuration = typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
      const effectiveDuration = hasValidDuration ? duration : lastKnownDuration;
      if (hasValidDuration) lastKnownDuration = duration;
      if (effectiveDuration > 0 && base.selectedSourceId) {
        sourceRuntimes[base.selectedSourceId] = { duration: effectiveDuration, updatedAt: Date.now() };
      }
      latest = { ...base, currentTime, duration: effectiveDuration, completed, sourceRuntimes: { ...sourceRuntimes } };
      schedule();
    },
    updateRuntime(sourceId: string, duration: number) {
      if (disposed || !Number.isFinite(duration) || duration <= 0) return;
      // Cross-device conflict resolution: updateRuntime is a RUNTIME-ONLY
      // update. It does NOT advance the playback position. The
      // positionAdvanced flag remains whatever it was (false unless a
      // prior update() in the same flush cycle set it to true). When
      // flush() fires, it will preserve basePositionUpdatedAt instead of
      // stamping now — preventing a stale-position record from looking
      // fresher than a real-position record from another device.
      sourceRuntimes[sourceId] = { duration, updatedAt: Date.now() };
      if (duration > 0) lastKnownDuration = duration; // Phase 20 fix: track duration.
      if (latest) {
        latest.sourceRuntimes = { ...sourceRuntimes };
      } else {
        // Phase 20 fix: use lastKnownDuration so the persisted record has a
        // valid duration instead of undefined/0.
        latest = { ...base, currentTime: knownCurrentTime, duration: lastKnownDuration, sourceRuntimes: { ...sourceRuntimes } };
        schedule();
      }
    },
    pause() {
      return flush();
    },
    complete(currentTime: number, duration?: number) {
      if (disposed) return Promise.resolve(); // Phase 9 fix: no-op if invalidated.
      knownCurrentTime = currentTime;
      // Cross-device conflict resolution: complete() is a position-
      // advancing update (the user reached the end). Mark this flush as
      // position-advancing so saveProgress stamps positionUpdatedAt = now.
      positionAdvanced = true;
      // Phase 20 fix: use effectiveDuration to preserve the last known duration.
      // Player UI V2 (Part 2, Phase 5): Infinity/NaN rejected — same finite
      // contract as update().
      const completeHasValid = typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
      const effectiveDuration = completeHasValid ? duration : lastKnownDuration;
      latest = { ...base, currentTime, duration: effectiveDuration, completed: true, sourceRuntimes: { ...sourceRuntimes } };
      return flush();
    },
    flush,
    getSourceRuntimes() { return { ...sourceRuntimes }; },
    getKnownCurrentTime() { return knownCurrentTime; },
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      latest = undefined;
      // Phase 9 fix (race-safe): identity-safe unregister. Only delete
      // the registry entry if it still belongs to THIS writer (same id).
      // If a newer writer has replaced us, the registry entry now belongs
      // to that newer writer, and we MUST NOT evict it — otherwise
      // removeFavoriteFromMyList() would be unable to invalidate the
      // active writer and its pending flush would recreate the deleted
      // progress.
      unregisterWriter(base.contentType, base.contentId, writerId);
    }
  };
  return writer;
}

// Phase 9: helper to get the runtime for a specific source from a progress record.
// Falls back to the record's top-level duration for backward compatibility.
export function getRuntimeForSource(record: WatchProgressRecord | undefined, sourceId: string | undefined): number {
  if (!record || !sourceId) return record?.duration ?? 0;
  if (record.sourceRuntimes && record.sourceRuntimes[sourceId]) {
    return record.sourceRuntimes[sourceId].duration;
  }
  // Backward compat: if no sourceRuntimes but the record has duration and selectedSourceId matches,
  // lazily use the top-level duration.
  if (record.selectedSourceId === sourceId && record.duration > 0) {
    return record.duration;
  }
  return record?.duration ?? 0;
}

// Phase 9 fix: format remaining time correctly.
// < 60 min: "Xm left"
// >= 60 min: "Xh Ym left" or "Xh left" if minutes is 0.
function formatRemainingTime(totalMinutes: number): string {
  if (totalMinutes <= 0) return 'Resume';
  if (totalMinutes < 60) return `${totalMinutes}m left`;
  const hours = Math.floor(totalMinutes / 60);
  const remainingMinutes = totalMinutes % 60;
  if (remainingMinutes === 0) return `${hours}h left`;
  return `${hours}h ${remainingMinutes}m left`;
}

export function progressLabel(record: WatchProgressRecord) {
  const effectiveDuration = getRuntimeForSource(record, record.selectedSourceId);
  const remaining = effectiveDuration > 0 ? Math.max(0, Math.round((effectiveDuration - record.currentTime) / 60)) : 0;
  const time = formatRemainingTime(remaining);
  if (record.contentType === 'movie') return time;
  if (record.season !== undefined && record.episode !== undefined) return `S${String(record.season).padStart(2, '0')} E${String(record.episode).padStart(2, '0')} · ${time}`;
  return time;
}

export function progressPercent(record: WatchProgressRecord) {
  const effectiveDuration = getRuntimeForSource(record, record.selectedSourceId);
  return effectiveDuration > 0 ? Math.min(100, Math.round((record.currentTime / effectiveDuration) * 100)) : 0;
}

export type FutureCloudProgressAdapter = {
  list(): Promise<CloudProgressRecord[]>;
  upsert(records: WatchProgressRecord[]): Promise<void>;
};

export async function mergeWithFutureCloud(adapter: FutureCloudProgressAdapter) {
  const local = await listProgress();
  const cloud = await adapter.list();
  const merged = mergeProgress(local, cloud);
  await Promise.all(merged.map(putProgress));
  await adapter.upsert(merged);
  return merged;
}
