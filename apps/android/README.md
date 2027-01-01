# Mavero Android

The Android client (Kotlin + Jetpack Compose, Media3, Hilt, Retrofit). It talks to the same
Mavero API as the web app — no logic is duplicated server-side.

## Module structure

One file = one responsibility. Hard owner rule: **no file over ~500 lines** (hard ceiling 700 —
if one goes over, split again); never 1000–1500 lines. New features go in NEW files, not
appended to an existing giant one. Visibility stays `private` unless another file needs it,
then `internal`.

```
app/src/main/java/com/mavero/app/
  data/content/         network read facade, split by endpoint family
    ContentRepository.kt      content / detail / seasons / streams / embeds / One Click / logo + catalog (discover pages, search, upcoming)
    DiscoverRepository.kt     Discover V2 family: batch / collection rails / filter grid / vibe / providers (+ its warm-up half)
    DiscoverGridQuery.kt      the filter-grid query model (encode/decode, chips, api query)
  data/library/         local library + sync (LibraryRepository, LocalLibraryRepository)
  data/network/         Retrofit API + DTOs (MaveroApi)
  data/prefs/           playback prefs (audio / subtitles / quality)
  data/progress/        watch-progress records (local + cloud)
  data/cache/           CatalogCache (write-through memory + DataStore)
  playback/             Media3 session: PlaybackContract, MaveroPlaybackService, StreamPicker
  di/                   Hilt modules
  ui/                   theme, shared components (PosterCard, StateViews, Shimmer), navigation
  feature/discover/
    DiscoverScreen.kt         the screen shell (state switch, hero + rails composition)
    DiscoverViewModel.kt      state + load orchestration (batch + collection rails, hero extras, surprise, sheet apply)
    DiscoverModels.kt         the state/data models other files reference (DiscoverState, rails, hero, vibe, OTT, theatre) + DTO→card mappers + rail config
    DiscoverFilterState.kt    the filter sheet's pending selection (FilterSheet, activeCount, toQuery)
    DiscoverVibe.kt           the AI-ask logic (askAi, vibe→query guard, suggestion chips)
    DiscoverOttPaging.kt      OTT provider curation + tab selection + theatre pagination
    DiscoverHero.kt           hero carousel (slides, TMDB logo title, dots, auto-advance, ambient client)
    DiscoverCards.kt          card width, CollectionCard, rail headers, LoadMoreTrigger
    DiscoverRails.kt          Continue Watching / collection / theatre / OTT rails
    DiscoverAskAi.kt          AskAiRow + VibeRailBlock
    DiscoverFilterSheet.kt    filter sheet (option tables, chips, year picker)
    DiscoverSurpriseSheet.kt  "Surprise me" mini sheet
    DiscoverChrome.kt         header, floating actions, ambient wash, skeletons
    DiscoverFilterGrid.kt     the "View all" grid screen
    DiscoverFilterGridModel.kt the grid's ViewModel (query, paging, chips, ask)
  feature/player/
    PlayerScreen.kt           the player screen shell + sheet routing
    PlayerViewModel.kt        state + stream start / candidate failover + controller session
    PlayerUpNext.kt           next-episode context, Up Next countdown, prefetch, episode switch
    PlayerTracks.kt           track selection / transport controls (audio, video, subtitles, speed)
    PlayerEmbeds.kt           embed fallback state + actions
    PlayerProgress.kt         progress save + resume plumbing
    PlayerControlsOverlay.kt  controls overlay, center overlay, error panel, embed top bar, Up Next card
    PlayerSheets.kt           source / option bottom sheets + sheet chips/rows
    PlayerFormat.kt           formatTime / formatSize helpers
    EmbedWebView.kt           the WebView embed surface
  feature/detail/
    DetailScreen.kt           the detail screen shell + top bar
    DetailBody.kt             the scrollable body (poster, actions, trailer, overview)
    DetailSections.kt         cast rail, metadata rows, episodes list, action buttons
    DetailViewModel.kt        detail + season + recommendations state
    DownloadSheet.kt          One Click download sheet
  feature/library/          LibraryScreen
  feature/search/           SearchScreen
  feature/settings/         SettingsScreen
  feature/auth/             SignInScreen
```

## Build / CI

`android.yml` builds the release APK on every push to `main` and uploads it as a workflow
artifact. CI is the compiler for this repo — there is no local Android SDK in the dev
environment.
