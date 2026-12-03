export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      // 2026-12-02 — in-app notifications (20261202000000_app_notifications.sql).
      app_notifications: {
        Row: {
          id: string
          title: string
          body: string
          level: string
          link_url: string | null
          link_label: string | null
          published_at: string
          expires_at: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          title: string
          body: string
          level?: string
          link_url?: string | null
          link_label?: string | null
          published_at?: string
          expires_at?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          title?: string
          body?: string
          level?: string
          link_url?: string | null
          link_label?: string | null
          published_at?: string
          expires_at?: string | null
        }
        Relationships: []
      }
      app_notification_state: {
        Row: {
          user_id: string
          notification_id: string
          seen_at: string | null
          dismissed_at: string | null
        }
        Insert: {
          user_id: string
          notification_id: string
          seen_at?: string | null
          dismissed_at?: string | null
        }
        Update: {
          seen_at?: string | null
          dismissed_at?: string | null
        }
        Relationships: []
      }
      device_pairing_requests: {
        Row: {
          id: string
          secret_hash: string
          short_code: string
          status: string
          requested_device_type: string
          requested_device_name: string
          requested_browser: string | null
          requested_os: string | null
          requested_platform: string | null
          approved_by_user_id: string | null
          approved_at: string | null
          exchange_code: string | null
          // Added by 20261003000000_device_pairing_exchange_lease.sql.
          exchange_lease_until: string | null
          exchange_claimed_at: string | null
          exchange_attempts: number
          manual_handle_hash: string | null
          manual_handle_user_id: string | null
          manual_handle_expires_at: string | null
          created_at: string
          expires_at: string
          consumed_at: string | null
        }
        Insert: {
          id?: string
          secret_hash: string
          short_code: string
          status?: string
          requested_device_type?: string
          requested_device_name?: string
          requested_browser?: string | null
          requested_os?: string | null
          requested_platform?: string | null
          approved_by_user_id?: string | null
          approved_at?: string | null
          exchange_code?: string | null
          exchange_lease_until?: string | null
          exchange_claimed_at?: string | null
          exchange_attempts?: number
          manual_handle_hash?: string | null
          manual_handle_user_id?: string | null
          manual_handle_expires_at?: string | null
          created_at?: string
          expires_at: string
          consumed_at?: string | null
        }
        Update: {
          id?: string
          secret_hash?: string
          short_code?: string
          status?: string
          requested_device_type?: string
          requested_device_name?: string
          requested_browser?: string | null
          requested_os?: string | null
          requested_platform?: string | null
          approved_by_user_id?: string | null
          approved_at?: string | null
          exchange_code?: string | null
          exchange_lease_until?: string | null
          exchange_claimed_at?: string | null
          exchange_attempts?: number
          manual_handle_hash?: string | null
          manual_handle_user_id?: string | null
          manual_handle_expires_at?: string | null
          created_at?: string
          expires_at?: string
          consumed_at?: string | null
        }
        Relationships: []
      }
      device_sessions: {
        Row: {
          id: string
          user_id: string
          supabase_session_id: string
          device_id: string
          device_type: string
          device_name: string
          browser: string | null
          os: string | null
          platform: string | null
          ip_hash: string | null
          created_at: string
          last_seen_at: string
          revoked_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          supabase_session_id: string
          device_id?: string
          device_type?: string
          device_name?: string
          browser?: string | null
          os?: string | null
          platform?: string | null
          ip_hash?: string | null
          created_at?: string
          last_seen_at?: string
          revoked_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          supabase_session_id?: string
          device_id?: string
          device_type?: string
          device_name?: string
          browser?: string | null
          os?: string | null
          platform?: string | null
          ip_hash?: string | null
          created_at?: string
          last_seen_at?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'device_sessions_user_id_fkey'
            columns: ['user_id']
            isOneToOne: false
            referencedRelation: 'users'
            referencedSchema: 'auth'
            referencedColumns: ['id']
          }
        ]
      }
      app_settings: {
        Row: {
          id: number
          adult_mode_allow_logged_in: boolean
          adult_mode_allow_guest: boolean
          updated_at: string
        }
        Insert: {
          id?: number
          adult_mode_allow_logged_in?: boolean
          adult_mode_allow_guest?: boolean
          updated_at?: string
        }
        Update: {
          id?: number
          adult_mode_allow_logged_in?: boolean
          adult_mode_allow_guest?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          user_id: string
          adult_mode_enabled: boolean
          updated_at: string
        }
        Insert: {
          user_id: string
          adult_mode_enabled?: boolean
          updated_at?: string
        }
        Update: {
          user_id?: string
          adult_mode_enabled?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      favorite_deletions: {
        Row: {
          content_id: string
          content_type: string
          deleted_at: string
          favorite_key: string
          user_id: string
        }
        Insert: {
          content_id: string
          content_type: string
          deleted_at?: string
          favorite_key: string
          user_id: string
        }
        Update: {
          content_id?: string
          content_type?: string
          deleted_at?: string
          favorite_key?: string
          user_id?: string
        }
        Relationships: []
      }
      favorites: {
        Row: {
          content_id: string
          content_type: string
          created_at: string
          favorite_key: string
          id: string
          snapshot: Json
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          content_id: string
          content_type: string
          created_at?: string
          favorite_key: string
          id?: string
          snapshot?: Json
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          content_id?: string
          content_type?: string
          created_at?: string
          favorite_key?: string
          id?: string
          snapshot?: Json
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
          role: string
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          role?: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          role?: string
          updated_at?: string
        }
        Relationships: []
      }
      // Added by 20260918000000_phase1_stremio_addons.sql.
      // Phase 1 Stremio HTTP addon registry; configuration foundation only.
      // Admin-only CRUD via RLS; NO public read policy in Phase 1.
      streaming_addons: {
        Row: {
          id: string
          name: string
          slug: string
          description: string | null
          manifest_url: string
          enabled: boolean
          status: string
          ordering: number
          logo: string | null
          version: string | null
          id_property: string | null
          supported_types: string[]
          id_prefixes: string[]
          resources: string[]
          last_checked_at: string | null
          last_success_at: string | null
          last_error: string | null
          capabilities: Json
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          description?: string | null
          manifest_url: string
          enabled?: boolean
          status?: string
          ordering?: number
          logo?: string | null
          version?: string | null
          id_property?: string | null
          supported_types?: string[]
          id_prefixes?: string[]
          resources?: string[]
          last_checked_at?: string | null
          last_success_at?: string | null
          last_error?: string | null
          capabilities?: Json
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          description?: string | null
          manifest_url?: string
          enabled?: boolean
          status?: string
          ordering?: number
          logo?: string | null
          version?: string | null
          id_property?: string | null
          supported_types?: string[]
          id_prefixes?: string[]
          resources?: string[]
          last_checked_at?: string | null
          last_success_at?: string | null
          last_error?: string | null
          capabilities?: Json
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      streaming_categories: {
        Row: {
          created_at: string
          description: string | null
          enabled: boolean
          id: string
          name: string
          ordering: number
          slug: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          name: string
          ordering?: number
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          name?: string
          ordering?: number
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      streaming_config_meta: {
        Row: {
          id: number
          updated_at: string
          version: number
        }
        Insert: {
          id?: number
          updated_at?: string
          version?: number
        }
        Update: {
          id?: number
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      streaming_default_sources: {
        Row: {
          content_type: string
          source_id: string
          updated_at: string
        }
        Insert: {
          content_type: string
          source_id: string
          updated_at?: string
        }
        Update: {
          content_type?: string
          source_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "streaming_default_sources_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "streaming_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      streaming_default_source_slots: {
        Row: {
          content_type: string
          position: number
          source_id: string
          updated_at: string
        }
        Insert: {
          content_type: string
          position: number
          source_id: string
          updated_at?: string
        }
        Update: {
          content_type?: string
          position?: number
          source_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "streaming_default_source_slots_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "streaming_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      streaming_provider_health: {
        Row: {
          consecutive_failures: number
          cooldown_until: string | null
          created_at: string
          failure_count: number
          last_checked_at: string | null
          last_failure_at: string | null
          last_failure_type: string | null
          last_success_at: string | null
          provider_id: string
          source_id: string
          status: string
          success_count: number
          updated_at: string
        }
        Insert: {
          consecutive_failures?: number
          cooldown_until?: string | null
          created_at?: string
          failure_count?: number
          last_checked_at?: string | null
          last_failure_at?: string | null
          last_failure_type?: string | null
          last_success_at?: string | null
          provider_id: string
          source_id: string
          status?: string
          success_count?: number
          updated_at?: string
        }
        Update: {
          consecutive_failures?: number
          cooldown_until?: string | null
          created_at?: string
          failure_count?: number
          last_checked_at?: string | null
          last_failure_at?: string | null
          last_failure_type?: string | null
          last_success_at?: string | null
          provider_id?: string
          source_id?: string
          status?: string
          success_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "streaming_provider_health_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "streaming_providers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "streaming_provider_health_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "streaming_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      streaming_providers: {
        Row: {
          adapter_id: string | null
          capabilities: Json
          created_at: string
          description: string | null
          enabled: boolean
          icon: string | null
          id: string
          integration_type: string
          name: string
          notes: string | null
          slug: string
          status: string
          updated_at: string
        }
        Insert: {
          adapter_id?: string | null
          capabilities?: Json
          created_at?: string
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          integration_type?: string
          name: string
          notes?: string | null
          slug: string
          status?: string
          updated_at?: string
        }
        Update: {
          adapter_id?: string | null
          capabilities?: Json
          created_at?: string
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          integration_type?: string
          name?: string
          notes?: string | null
          slug?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      streaming_public_categories: {
        Row: {
          description: string | null
          enabled: boolean
          id: string
          name: string
          ordering: number
          slug: string
        }
        Insert: {
          description?: string | null
          enabled: boolean
          id: string
          name: string
          ordering: number
          slug: string
        }
        Update: {
          description?: string | null
          enabled?: boolean
          id?: string
          name?: string
          ordering?: number
          slug?: string
        }
        Relationships: []
      }
      streaming_public_providers: {
        Row: {
          capabilities: Json
          description: string | null
          enabled: boolean
          icon: string | null
          id: string
          integration_type: string
          name: string
          slug: string
          status: string
        }
        Insert: {
          capabilities?: Json
          description?: string | null
          enabled: boolean
          icon?: string | null
          id: string
          integration_type: string
          name: string
          slug: string
          status: string
        }
        Update: {
          capabilities?: Json
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          integration_type?: string
          name?: string
          slug?: string
          status?: string
        }
        Relationships: []
      }
      streaming_public_source_categories: {
        Row: {
          category_id: string
          created_at: string
          ordering: number
          source_id: string
        }
        Insert: {
          category_id: string
          created_at: string
          ordering: number
          source_id: string
        }
        Update: {
          category_id?: string
          created_at?: string
          ordering?: number
          source_id?: string
        }
        Relationships: []
      }
      streaming_public_sources: {
        Row: {
          audio_languages: string[]
          badge: string | null
          capabilities: Json
          description: string | null
          enabled: boolean
          icon: string | null
          id: string
          identifier_mode: string
          integration_type: string | null
          language: string | null
          name: string
          ordering: number
          provider_id: string
          quality_capability: string[]
          slug: string
          status: string
          subtitle_capability: boolean
          visibility: string
        }
        Insert: {
          audio_languages?: string[]
          badge?: string | null
          capabilities?: Json
          description?: string | null
          enabled: boolean
          icon?: string | null
          id: string
          identifier_mode: string
          integration_type?: string | null
          language?: string | null
          name: string
          ordering: number
          provider_id: string
          quality_capability?: string[]
          slug: string
          status: string
          subtitle_capability?: boolean
          visibility: string
        }
        Update: {
          audio_languages?: string[]
          badge?: string | null
          capabilities?: Json
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          identifier_mode?: string
          integration_type?: string | null
          language?: string | null
          name?: string
          ordering?: number
          provider_id?: string
          quality_capability?: string[]
          slug?: string
          status?: string
          subtitle_capability?: boolean
          visibility?: string
        }
        Relationships: []
      }
      streaming_source_categories: {
        Row: {
          category_id: string
          created_at: string
          ordering: number
          source_id: string
        }
        Insert: {
          category_id: string
          created_at?: string
          ordering?: number
          source_id: string
        }
        Update: {
          category_id?: string
          created_at?: string
          ordering?: number
          source_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "streaming_source_categories_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "streaming_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "streaming_source_categories_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: false
            referencedRelation: "streaming_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      streaming_sources: {
        Row: {
          anime_template: string | null
          audio_languages: string[]
          badge: string | null
          capabilities: Json
          created_at: string
          description: string | null
          enabled: boolean
          icon: string | null
          id: string
          identifier_mode: string
          integration_type: string | null
          language: string | null
          movie_template: string | null
          name: string
          notes: string | null
          ordering: number
          provider_id: string
          quality_capability: string[]
          series_template: string | null
          slug: string
          status: string
          subtitle_capability: boolean
          updated_at: string
          visibility: string
        }
        Insert: {
          anime_template?: string | null
          audio_languages?: string[]
          badge?: string | null
          capabilities?: Json
          created_at?: string
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          identifier_mode?: string
          integration_type?: string | null
          language?: string | null
          movie_template?: string | null
          name: string
          notes?: string | null
          ordering?: number
          provider_id: string
          quality_capability?: string[]
          series_template?: string | null
          slug: string
          status?: string
          subtitle_capability?: boolean
          updated_at?: string
          visibility?: string
        }
        Update: {
          anime_template?: string | null
          audio_languages?: string[]
          badge?: string | null
          capabilities?: Json
          created_at?: string
          description?: string | null
          enabled?: boolean
          icon?: string | null
          id?: string
          identifier_mode?: string
          integration_type?: string | null
          language?: string | null
          movie_template?: string | null
          name?: string
          notes?: string | null
          ordering?: number
          provider_id?: string
          quality_capability?: string[]
          series_template?: string | null
          slug?: string
          status?: string
          subtitle_capability?: boolean
          updated_at?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "streaming_sources_provider_id_fkey"
            columns: ["provider_id"]
            isOneToOne: false
            referencedRelation: "streaming_providers"
            referencedColumns: ["id"]
          },
        ]
      }
      // Added by 20260915000000_download_providers.sql.
      // Separate downloader registry (independent from streaming provider/source).
      download_providers: {
        Row: {
          id: string
          name: string
          slug: string
          description: string | null
          icon: string | null
          enabled: boolean
          is_default: boolean
          ordering: number
          supports_movie: boolean
          supports_tv: boolean
          movie_url_template: string | null
          tv_url_template: string | null
          // Added by 20261007000000_download_provider_type.sql.
          type: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          description?: string | null
          icon?: string | null
          enabled?: boolean
          is_default?: boolean
          ordering?: number
          supports_movie?: boolean
          supports_tv?: boolean
          movie_url_template?: string | null
          tv_url_template?: string | null
          type?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          description?: string | null
          icon?: string | null
          enabled?: boolean
          is_default?: boolean
          ordering?: number
          supports_movie?: boolean
          supports_tv?: boolean
          movie_url_template?: string | null
          tv_url_template?: string | null
          type?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      // Added by 20260915000000_download_providers.sql.
      // Independent cache-invalidation version counter for the downloader
      // registry (never shared with streaming_config_meta).
      download_providers_config_meta: {
        Row: {
          id: number
          version: number
          updated_at: string
        }
        Insert: {
          id?: number
          version?: number
          updated_at?: string
        }
        Update: {
          id?: number
          version?: number
          updated_at?: string
        }
        Relationships: []
      }
      watch_history: {
        Row: {
          completion_state: string
          content_id: string
          content_type: string
          created_at: string
          duration: number
          episode: number | null
          episode_title: string | null
          event_key: string
          event_type: string
          id: string
          occurred_at: string
          position_seconds: number
          season: number | null
          snapshot: Json
          user_id: string
        }
        Insert: {
          completion_state?: string
          content_id: string
          content_type: string
          created_at?: string
          duration?: number
          episode?: number | null
          episode_title?: string | null
          event_key: string
          event_type: string
          id?: string
          occurred_at?: string
          position_seconds?: number
          season?: number | null
          snapshot?: Json
          user_id: string
        }
        Update: {
          completion_state?: string
          content_id?: string
          content_type?: string
          created_at?: string
          duration?: number
          episode?: number | null
          episode_title?: string | null
          event_key?: string
          event_type?: string
          id?: string
          occurred_at?: string
          position_seconds?: number
          season?: number | null
          snapshot?: Json
          user_id?: string
        }
        Relationships: []
      }
      watch_progress: {
        Row: {
          completion_state: string
          content_id: string
          content_type: string
          created_at: string
          duration: number
          episode: number | null
          episode_title: string | null
          id: string
          last_watched_at: string
          position_seconds: number
          // Cross-device conflict resolution: timestamp of the LAST
          // update that actually advanced the playback position. NULL
          // for pre-migration rows (fall back to updated_at).
          position_updated_at: string | null
          progress_key: string
          season: number | null
          selected_source_id: string | null
          snapshot: Json
          source_runtimes: Json | null
          updated_at: string
          user_id: string
        }
        Insert: {
          completion_state?: string
          content_id: string
          content_type: string
          created_at?: string
          duration?: number
          episode?: number | null
          episode_title?: string | null
          id?: string
          last_watched_at?: string
          position_seconds?: number
          position_updated_at?: string | null
          progress_key: string
          season?: number | null
          selected_source_id?: string | null
          snapshot?: Json
          source_runtimes?: Json | null
          updated_at?: string
          user_id: string
        }
        Update: {
          completion_state?: string
          content_id?: string
          content_type?: string
          created_at?: string
          duration?: number
          episode?: number | null
          episode_title?: string | null
          id?: string
          last_watched_at?: string
          position_seconds?: number
          position_updated_at?: string | null
          progress_key?: string
          season?: number | null
          selected_source_id?: string | null
          snapshot?: Json
          source_runtimes?: Json | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      // Added by 20261008000000_analytics_foundation.sql.
      // Phase 1 Analytics Foundation — canonical raw event table.
      // Admin-only reads (RLS); writes via service-role admin client only.
      // Closed taxonomy enforced by CHECK constraint. Idempotent on event_id.
      analytics_events: {
        Row: {
          event_id: string
          anonymous_id: string
          user_id: string | null
          session_id: string | null
          event_name: string
          event_time: string
          content_id: string | null
          content_type: string | null
          provider_id: string | null
          source_id: string | null
          metadata: Json
          request_id: string | null
          ip_hash: string | null
          user_agent: string | null
          ingested_at: string
        }
        Insert: {
          event_id: string
          anonymous_id: string
          user_id?: string | null
          session_id?: string | null
          event_name: string
          event_time?: string
          content_id?: string | null
          content_type?: string | null
          provider_id?: string | null
          source_id?: string | null
          metadata?: Json
          request_id?: string | null
          ip_hash?: string | null
          user_agent?: string | null
          ingested_at?: string
        }
        Update: {
          event_id?: string
          anonymous_id?: string
          user_id?: string | null
          session_id?: string | null
          event_name?: string
          event_time?: string
          content_id?: string | null
          content_type?: string | null
          provider_id?: string | null
          source_id?: string | null
          metadata?: Json
          request_id?: string | null
          ip_hash?: string | null
          user_agent?: string | null
          ingested_at?: string
        }
        Relationships: []
      }
      // Added by 20261008000000_analytics_foundation.sql.
      // Phase 1 Analytics Foundation — analytics session registry
      // (separate from auth device_sessions). One row per analytics
      // session_id; upserted by the ingest endpoint. Admin-only reads.
      analytics_sessions: {
        Row: {
          session_id: string
          anonymous_id: string
          user_id: string | null
          started_at: string
          last_activity_at: string
          ended_at: string | null
          device_type: string | null
          metadata: Json
          created_at: string
        }
        Insert: {
          session_id: string
          anonymous_id: string
          user_id?: string | null
          started_at?: string
          last_activity_at?: string
          ended_at?: string | null
          device_type?: string | null
          metadata?: Json
          created_at?: string
        }
        Update: {
          session_id?: string
          anonymous_id?: string
          user_id?: string | null
          started_at?: string
          last_activity_at?: string
          ended_at?: string | null
          device_type?: string | null
          metadata?: Json
          created_at?: string
        }
        Relationships: []
      }
      // Added by 20260928200724_phase2_hosting_database_foundation.sql.
      // Phase 2 — Vidara + Abyss hosting database foundation.
      // 7 new tables for the canonical hosting domain. All are
      // admin-only (RLS: is_admin() on all commands). Reuses the
      // existing set_updated_at() trigger function and is_admin()
      // authorization helper. No provider API calls implemented in
      // Phase 2 — these tables are schema-foundation only.
      media_items: {
        Row: {
          id: string
          canonical_key: string
          content_type: string
          tmdb_id: string
          imdb_id: string | null
          title: string
          year: number | null
          season: number | null
          episode: number | null
          episode_title: string | null
          parent_media_id: string | null
          poster_path: string | null
          backdrop_path: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          canonical_key: string
          content_type: string
          tmdb_id: string
          imdb_id?: string | null
          title: string
          year?: number | null
          season?: number | null
          episode?: number | null
          episode_title?: string | null
          parent_media_id?: string | null
          poster_path?: string | null
          backdrop_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          canonical_key?: string
          content_type?: string
          tmdb_id?: string
          imdb_id?: string | null
          title?: string
          year?: number | null
          season?: number | null
          episode?: number | null
          episode_title?: string | null
          parent_media_id?: string | null
          poster_path?: string | null
          backdrop_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_items_parent_media_id_fkey'
            columns: ['parent_media_id']
            isOneToOne: false
            referencedRelation: 'media_items'
            referencedColumns: ['id']
          },
        ]
      }
      media_folders: {
        Row: {
          id: string
          parent_id: string | null
          canonical_key: string
          kind: string
          name: string
          content_type: string | null
          tmdb_id: string | null
          year: number | null
          season: number | null
          media_item_id: string | null
          sort_order: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          parent_id?: string | null
          canonical_key: string
          kind: string
          name: string
          content_type?: string | null
          tmdb_id?: string | null
          year?: number | null
          season?: number | null
          media_item_id?: string | null
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          parent_id?: string | null
          canonical_key?: string
          kind?: string
          name?: string
          content_type?: string | null
          tmdb_id?: string | null
          year?: number | null
          season?: number | null
          media_item_id?: string | null
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_folders_parent_id_fkey'
            columns: ['parent_id']
            isOneToOne: false
            referencedRelation: 'media_folders'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_folders_media_item_id_fkey'
            columns: ['media_item_id']
            isOneToOne: false
            referencedRelation: 'media_items'
            referencedColumns: ['id']
          },
        ]
      }
      provider_folder_mappings: {
        Row: {
          id: string
          canonical_folder_id: string
          provider_source_id: string | null
          provider_folder_id: string | null
          provider_folder_path: string | null
          provider_folder_metadata: Json
          last_synced_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          canonical_folder_id: string
          provider_source_id?: string | null
          provider_folder_id?: string | null
          provider_folder_path?: string | null
          provider_folder_metadata?: Json
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          canonical_folder_id?: string
          provider_source_id?: string | null
          provider_folder_id?: string | null
          provider_folder_path?: string | null
          provider_folder_metadata?: Json
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'provider_folder_mappings_canonical_folder_id_fkey'
            columns: ['canonical_folder_id']
            isOneToOne: false
            referencedRelation: 'media_folders'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'provider_folder_mappings_provider_source_id_fkey'
            columns: ['provider_source_id']
            isOneToOne: false
            referencedRelation: 'streaming_sources'
            referencedColumns: ['id']
          },
        ]
      }
      media_assets: {
        Row: {
          id: string
          media_item_id: string
          provider_source_id: string | null
          provider_folder_mapping_id: string | null
          provider_asset_id: string | null
          provider_video_id: string | null
          playback_url: string | null
          filename: string | null
          title: string | null
          status: string
          provider_status: string | null
          mavero_status: string
          source_quality: string | null
          available_qualities: string[]
          audio_languages: string[]
          has_subtitles: boolean
          duration_seconds: number | null
          size_bytes: number | null
          thumbnail_url: string | null
          provider_metadata: Json
          error_code: string | null
          error_message: string | null
          last_synced_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          media_item_id: string
          provider_source_id?: string | null
          provider_folder_mapping_id?: string | null
          provider_asset_id?: string | null
          provider_video_id?: string | null
          playback_url?: string | null
          filename?: string | null
          title?: string | null
          status?: string
          provider_status?: string | null
          mavero_status?: string
          source_quality?: string | null
          available_qualities?: string[]
          audio_languages?: string[]
          has_subtitles?: boolean
          duration_seconds?: number | null
          size_bytes?: number | null
          thumbnail_url?: string | null
          provider_metadata?: Json
          error_code?: string | null
          error_message?: string | null
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          media_item_id?: string
          provider_source_id?: string | null
          provider_folder_mapping_id?: string | null
          provider_asset_id?: string | null
          provider_video_id?: string | null
          playback_url?: string | null
          filename?: string | null
          title?: string | null
          status?: string
          provider_status?: string | null
          mavero_status?: string
          source_quality?: string | null
          available_qualities?: string[]
          audio_languages?: string[]
          has_subtitles?: boolean
          duration_seconds?: number | null
          size_bytes?: number | null
          thumbnail_url?: string | null
          provider_metadata?: Json
          error_code?: string | null
          error_message?: string | null
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_assets_media_item_id_fkey'
            columns: ['media_item_id']
            isOneToOne: false
            referencedRelation: 'media_items'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_assets_provider_source_id_fkey'
            columns: ['provider_source_id']
            isOneToOne: false
            referencedRelation: 'streaming_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_assets_provider_folder_mapping_id_fkey'
            columns: ['provider_folder_mapping_id']
            isOneToOne: false
            referencedRelation: 'provider_folder_mappings'
            referencedColumns: ['id']
          },
        ]
      }
      media_upload_operations: {
        Row: {
          id: string
          media_item_id: string
          provider_source_id: string | null
          media_asset_id: string | null
          parent_operation_id: string | null
          provider_asset_id: string | null
          status: string
          attempt_number: number
          progress_percent: number | null
          source_quality: string | null
          source_filename: string | null
          source_url: string | null
          error_code: string | null
          error_message: string | null
          requested_by_user_id: string | null
          queued_at: string
          upload_started_at: string | null
          uploaded_at: string | null
          processing_started_at: string | null
          ready_at: string | null
          failed_at: string | null
          cancelled_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          media_item_id: string
          provider_source_id?: string | null
          media_asset_id?: string | null
          parent_operation_id?: string | null
          provider_asset_id?: string | null
          status?: string
          attempt_number?: number
          progress_percent?: number | null
          source_quality?: string | null
          source_filename?: string | null
          source_url?: string | null
          error_code?: string | null
          error_message?: string | null
          requested_by_user_id?: string | null
          queued_at?: string
          upload_started_at?: string | null
          uploaded_at?: string | null
          processing_started_at?: string | null
          ready_at?: string | null
          failed_at?: string | null
          cancelled_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          media_item_id?: string
          provider_source_id?: string | null
          media_asset_id?: string | null
          parent_operation_id?: string | null
          provider_asset_id?: string | null
          status?: string
          attempt_number?: number
          progress_percent?: number | null
          source_quality?: string | null
          source_filename?: string | null
          source_url?: string | null
          error_code?: string | null
          error_message?: string | null
          requested_by_user_id?: string | null
          queued_at?: string
          upload_started_at?: string | null
          uploaded_at?: string | null
          processing_started_at?: string | null
          ready_at?: string | null
          failed_at?: string | null
          cancelled_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_upload_operations_media_item_id_fkey'
            columns: ['media_item_id']
            isOneToOne: false
            referencedRelation: 'media_items'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_upload_operations_provider_source_id_fkey'
            columns: ['provider_source_id']
            isOneToOne: false
            referencedRelation: 'streaming_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_upload_operations_media_asset_id_fkey'
            columns: ['media_asset_id']
            isOneToOne: false
            referencedRelation: 'media_assets'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_upload_operations_parent_operation_id_fkey'
            columns: ['parent_operation_id']
            isOneToOne: false
            referencedRelation: 'media_upload_operations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_upload_operations_requested_by_user_id_fkey'
            columns: ['requested_by_user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
        ]
      }
      media_operations: {
        Row: {
          id: string
          admin_user_id: string | null
          media_item_id: string | null
          media_asset_id: string | null
          provider_source_id: string | null
          upload_operation_id: string | null
          action: string
          status: string
          details: Json
          error_code: string | null
          error_message: string | null
          occurred_at: string
          created_at: string
        }
        Insert: {
          id?: string
          admin_user_id?: string | null
          media_item_id?: string | null
          media_asset_id?: string | null
          provider_source_id?: string | null
          upload_operation_id?: string | null
          action: string
          status?: string
          details?: Json
          error_code?: string | null
          error_message?: string | null
          occurred_at?: string
          created_at?: string
        }
        Update: {
          id?: string
          admin_user_id?: string | null
          media_item_id?: string | null
          media_asset_id?: string | null
          provider_source_id?: string | null
          upload_operation_id?: string | null
          action?: string
          status?: string
          details?: Json
          error_code?: string | null
          error_message?: string | null
          occurred_at?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'media_operations_admin_user_id_fkey'
            columns: ['admin_user_id']
            isOneToOne: false
            referencedRelation: 'profiles'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_operations_media_item_id_fkey'
            columns: ['media_item_id']
            isOneToOne: false
            referencedRelation: 'media_items'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_operations_media_asset_id_fkey'
            columns: ['media_asset_id']
            isOneToOne: false
            referencedRelation: 'media_assets'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_operations_provider_source_id_fkey'
            columns: ['provider_source_id']
            isOneToOne: false
            referencedRelation: 'streaming_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'media_operations_upload_operation_id_fkey'
            columns: ['upload_operation_id']
            isOneToOne: false
            referencedRelation: 'media_upload_operations'
            referencedColumns: ['id']
          },
        ]
      }
      media_availability_requests: {
        Row: {
          id: string
          canonical_key: string
          content_type: string
          tmdb_id: string
          imdb_id: string | null
          season: number | null
          episode: number | null
          title_snapshot: string
          episode_title_snapshot: string | null
          year: number | null
          request_count: number
          first_requested_at: string
          last_requested_at: string
          last_user_kind: string
          status: string
          priority: number
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          canonical_key: string
          content_type: string
          tmdb_id: string
          imdb_id?: string | null
          season?: number | null
          episode?: number | null
          title_snapshot: string
          episode_title_snapshot?: string | null
          year?: number | null
          request_count?: number
          first_requested_at?: string
          last_requested_at?: string
          last_user_kind?: string
          status?: string
          priority?: number
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          canonical_key?: string
          content_type?: string
          tmdb_id?: string
          imdb_id?: string | null
          season?: number | null
          episode?: number | null
          title_snapshot?: string
          episode_title_snapshot?: string | null
          year?: number | null
          request_count?: number
          first_requested_at?: string
          last_requested_at?: string
          last_user_kind?: string
          status?: string
          priority?: number
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      // Added by 20261101000000_cloudstream_cs1.sql.
      // CS-1 CloudStream repository catalog (metadata only). Admin-only CRUD
      // via RLS; NO public read policy. Repository sync parses CS.json ->
      // pluginLists -> plugins.json; .cs3 artifacts are never fetched/executed.
      cloudstream_repositories: {
        Row: {
          id: string
          name: string
          url: string
          description: string | null
          icon_url: string | null
          enabled: boolean
          status: string
          // Added by 20261101000002_extension_phase2_unified_adapters.sql.
          // Phase 2 unified Extension catalog: manifest schema this repo syncs.
          integration_type: string
          last_synced_at: string | null
          last_checked_at: string | null
          last_error: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          url: string
          description?: string | null
          icon_url?: string | null
          enabled?: boolean
          status?: string
          integration_type?: string
          last_synced_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          url?: string
          description?: string | null
          icon_url?: string | null
          enabled?: boolean
          status?: string
          integration_type?: string
          last_synced_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      // Added by 20261101000000_cloudstream_cs1.sql.
      // CS-1 CloudStream extension catalog: one row per discovered extension
      // (internalName) per repository. tv_types stores CloudStream TvType
      // enum NAMES (real wire format, AC-002). adapter_status derives from the
      // code-owned adapter registry (empty in CS-1) + plugin self-reported
      // status; discovery NEVER implies runtime compatibility.
      cloudstream_extensions: {
        Row: {
          id: string
          repository_id: string
          internal_name: string
          name: string | null
          version: number | null
          api_version: number | null
          description: string | null
          authors: string[]
          language: string | null
          tv_types: string[]
          plugin_url: string | null
          plugin_status: number | null
          icon_url: string | null
          file_hash: string | null
          file_size_bytes: number | null
          source_url: string | null
          enabled: boolean
          adapter_status: string
          mavero_adapter_id: string | null
          adapter_version: string | null
          // Added by 20261101000002_extension_phase2_unified_adapters.sql.
          // Phase 2 unified Extension catalog + permanent adapter registry.
          integration_type: string
          media_types: string[]
          adapter_state: string
          provider_metadata: Record<string, unknown> | null
          module_url: string | null
          version_text: string | null
          last_tested_at: string | null
          last_test_error: string | null
          // Added by 20261101000003_extension_phase3_builder.sql.
          // Phase 3 Builder bookkeeping: active artifact pointer + provenance.
          generated_adapter_version: number | null
          builder_version: string | null
          last_build_at: string | null
          last_build_error: string | null
          last_checked_at: string | null
          last_error: string | null
          // Added by 20261102000000_adapter_build_lifecycle.sql.
          // The build job that owns the current building/testing transition
          // (late-write guard; cleared on terminal writes).
          current_build_job_id: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          repository_id: string
          internal_name: string
          name?: string | null
          version?: number | null
          api_version?: number | null
          description?: string | null
          authors?: string[]
          language?: string | null
          tv_types?: string[]
          plugin_url?: string | null
          plugin_status?: number | null
          icon_url?: string | null
          file_hash?: string | null
          file_size_bytes?: number | null
          source_url?: string | null
          enabled?: boolean
          adapter_status?: string
          mavero_adapter_id?: string | null
          adapter_version?: string | null
          integration_type?: string
          media_types?: string[]
          adapter_state?: string
          provider_metadata?: Record<string, unknown> | null
          module_url?: string | null
          version_text?: string | null
          last_tested_at?: string | null
          last_test_error?: string | null
          generated_adapter_version?: number | null
          builder_version?: string | null
          last_build_at?: string | null
          last_build_error?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          current_build_job_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          repository_id?: string
          internal_name?: string
          name?: string | null
          version?: number | null
          api_version?: number | null
          description?: string | null
          authors?: string[]
          language?: string | null
          tv_types?: string[]
          plugin_url?: string | null
          plugin_status?: number | null
          icon_url?: string | null
          file_hash?: string | null
          file_size_bytes?: number | null
          source_url?: string | null
          enabled?: boolean
          adapter_status?: string
          mavero_adapter_id?: string | null
          adapter_version?: string | null
          integration_type?: string
          media_types?: string[]
          adapter_state?: string
          provider_metadata?: Record<string, unknown> | null
          module_url?: string | null
          version_text?: string | null
          last_tested_at?: string | null
          last_test_error?: string | null
          generated_adapter_version?: number | null
          builder_version?: string | null
          last_build_at?: string | null
          last_build_error?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          current_build_job_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'cloudstream_extensions_repository_id_fkey'
            columns: ['repository_id']
            isOneToOne: false
            referencedRelation: 'cloudstream_repositories'
            referencedColumns: ['id']
          },
        ]
      }
      // Added by 20261101000003_extension_phase3_builder.sql.
      // Phase 3 permanent adapter artifacts: IMMUTABLE versioned Builder
      // output (constrained declarative DSL — NO executable code). One row
      // per (canonical_key, adapter_version); sha256-verified before
      // persistence AND before interpretation. Old versions retained
      // forever; the ACTIVE version is the extension row's
      // generated_adapter_version pointer (atomic promotion). Admin-only
      // via RLS (CS-1 posture).
      cloudstream_adapter_artifacts: {
        Row: {
          id: string
          canonical_key: string
          integration_type: string
          provider_id: string
          adapter_version: number
          strategy: string
          artifact: Record<string, unknown>
          artifact_hash: string
          source_revision: string | null
          builder_version: string
          test_report: Record<string, unknown> | null
          created_at: string
        }
        Insert: {
          id?: string
          canonical_key: string
          integration_type: string
          provider_id: string
          adapter_version: number
          strategy?: string
          artifact: Record<string, unknown>
          artifact_hash: string
          source_revision?: string | null
          builder_version: string
          test_report?: Record<string, unknown> | null
          created_at?: string
        }
        Update: {
          id?: string
          canonical_key?: string
          integration_type?: string
          provider_id?: string
          adapter_version?: number
          strategy?: string
          artifact?: Record<string, unknown>
          artifact_hash?: string
          source_revision?: string | null
          builder_version?: string
          test_report?: Record<string, unknown> | null
          created_at?: string
        }
        Relationships: []
      }
      // Added by 20261102000000_adapter_build_lifecycle.sql.
      // Durable adapter-build jobs: the admin create-adapter request queues
      // a row and returns immediately; a background executor claims it and
      // runs the full build pipeline; a deterministic reconciler recovers
      // stale rows (no build can stay in building/testing forever).
      cloudstream_adapter_build_jobs: {
        Row: {
          id: string
          extension_id: string
          canonical_key: string
          attempt: number
          state: string
          requested_adapter_version: number
          prior_adapter_state: string
          result_kind: string | null
          result_adapter_version: number | null
          error_code: string | null
          error_message: string | null
          test_inputs: Record<string, unknown> | null
          created_by: string | null
          created_at: string
          started_at: string | null
          finished_at: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          extension_id: string
          canonical_key: string
          attempt?: number
          state?: string
          requested_adapter_version: number
          prior_adapter_state: string
          result_kind?: string | null
          result_adapter_version?: number | null
          error_code?: string | null
          error_message?: string | null
          test_inputs?: Record<string, unknown> | null
          created_by?: string | null
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          extension_id?: string
          canonical_key?: string
          attempt?: number
          state?: string
          requested_adapter_version?: number
          prior_adapter_state?: string
          result_kind?: string | null
          result_adapter_version?: number | null
          error_code?: string | null
          error_message?: string | null
          test_inputs?: Record<string, unknown> | null
          created_by?: string | null
          created_at?: string
          started_at?: string | null
          finished_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'cloudstream_adapter_build_jobs_extension_id_fkey'
            columns: ['extension_id']
            isOneToOne: false
            referencedRelation: 'cloudstream_extensions'
            referencedColumns: ['id']
          },
        ]
      }
      // Added by 20261120000000_livetv_source_registry.sql — Phase 1 of the
      // Unified Live TV Source Management project (docs/livetv/). The
      // livetv_* family models the four unified concepts separately:
      // sources (registry), canonical channels + source entries + typed
      // endpoints (mapping), playback candidates (priority), and NO table
      // for playback engines (derived from endpoint kind at dispatch).
      // Additive-only, no FK edges into existing tables, RLS fail-closed
      // admin-only (no anon policies in Phase 1).
      livetv_config_meta: {
        Row: {
          id: number
          version: number
          unified_enabled: boolean
          nav_visible: boolean
          updated_at: string
        }
        Insert: {
          id?: number
          version?: number
          unified_enabled?: boolean
          nav_visible?: boolean
          updated_at?: string
        }
        Update: {
          id?: number
          version?: number
          unified_enabled?: boolean
          nav_visible?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      // 2026-12-03 — Nxsha scraper admin toggles (Part B).
      nxsha_scrapers: {
        Row: {
          scraper_id: string
          enabled: boolean
          sort_order: number
          updated_at: string
        }
        Insert: {
          scraper_id: string
          enabled?: boolean
          sort_order?: number
          updated_at?: string
        }
        Update: {
          scraper_id?: string
          enabled?: boolean
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      // 2026-12-03 — User scraper credentials (Part C — Febbox cookie).
      user_scraper_credentials: {
        Row: {
          user_id: string
          scraper_id: string
          credential: string
          updated_at: string
        }
        Insert: {
          user_id: string
          scraper_id: string
          credential: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          scraper_id?: string
          credential?: string
          updated_at?: string
        }
        Relationships: []
      }
      app_config: {
        Row: {
          id: number
          telegram_url: string | null
          discord_url: string | null
          updated_at: string
          scraper_vidsrc_embed_domain: string | null
          scraper_vidsrc_cdn_domains: string | null
          scraper_enabled: boolean
          livetv_indian_proxy_url: string | null
          direct_stream_nxsha_enabled: boolean
        }
        Insert: {
          id?: number
          telegram_url?: string | null
          discord_url?: string | null
          updated_at?: string
          scraper_vidsrc_embed_domain?: string | null
          scraper_vidsrc_cdn_domains?: string | null
          scraper_enabled?: boolean
          livetv_indian_proxy_url?: string | null
          direct_stream_nxsha_enabled?: boolean
        }
        Update: {
          id?: number
          telegram_url?: string | null
          discord_url?: string | null
          updated_at?: string
          scraper_vidsrc_embed_domain?: string | null
          scraper_vidsrc_cdn_domains?: string | null
          scraper_enabled?: boolean
          livetv_indian_proxy_url?: string | null
          direct_stream_nxsha_enabled?: boolean
        }
        Relationships: []
      }
      livetv_sources: {
        Row: {
          id: string
          slug: string
          name: string
          source_type: string
          builtin: boolean
          enabled: boolean
          status: string
          priority: number
          visibility: string
          capabilities: Json
          config: Json
          description: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          slug: string
          name: string
          source_type: string
          builtin?: boolean
          enabled?: boolean
          status?: string
          priority?: number
          visibility?: string
          capabilities?: Json
          config?: Json
          description?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          slug?: string
          name?: string
          source_type?: string
          builtin?: boolean
          enabled?: boolean
          status?: string
          priority?: number
          visibility?: string
          capabilities?: Json
          config?: Json
          description?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      livetv_channels: {
        Row: {
          id: string
          name: string
          category: string | null
          logo_url: string | null
          dedup_key: string | null
          enabled: boolean
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          category?: string | null
          logo_url?: string | null
          dedup_key?: string | null
          enabled?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          category?: string | null
          logo_url?: string | null
          dedup_key?: string | null
          enabled?: boolean
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      livetv_source_channels: {
        Row: {
          id: string
          source_id: string
          source_channel_id: string
          canonical_channel_id: string | null
          name: string
          category: string | null
          logo_url: string | null
          tvg_id: string | null
          enabled: boolean
          metadata: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          source_id: string
          source_channel_id: string
          canonical_channel_id?: string | null
          name: string
          category?: string | null
          logo_url?: string | null
          tvg_id?: string | null
          enabled?: boolean
          metadata?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          source_id?: string
          source_channel_id?: string
          canonical_channel_id?: string | null
          name?: string
          category?: string | null
          logo_url?: string | null
          tvg_id?: string | null
          enabled?: boolean
          metadata?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'livetv_source_channels_source_id_fkey'
            columns: ['source_id']
            isOneToOne: false
            referencedRelation: 'livetv_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'livetv_source_channels_canonical_channel_id_fkey'
            columns: ['canonical_channel_id']
            isOneToOne: false
            referencedRelation: 'livetv_channels'
            referencedColumns: ['id']
          },
        ]
      }
      livetv_playback_endpoints: {
        Row: {
          id: string
          source_channel_id: string
          endpoint_kind: string
          stream_format: string | null
          url: string
          ordering: number
          enabled: boolean
          label: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          source_channel_id: string
          endpoint_kind: string
          stream_format?: string | null
          url: string
          ordering?: number
          enabled?: boolean
          label?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          source_channel_id?: string
          endpoint_kind?: string
          stream_format?: string | null
          url?: string
          ordering?: number
          enabled?: boolean
          label?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'livetv_playback_endpoints_source_channel_id_fkey'
            columns: ['source_channel_id']
            isOneToOne: false
            referencedRelation: 'livetv_source_channels'
            referencedColumns: ['id']
          },
        ]
      }
      livetv_playback_candidates: {
        Row: {
          id: string
          channel_id: string
          endpoint_id: string
          priority: number
          enabled: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          channel_id: string
          endpoint_id: string
          priority?: number
          enabled?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          channel_id?: string
          endpoint_id?: string
          priority?: number
          enabled?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'livetv_playback_candidates_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'livetv_channels'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'livetv_playback_candidates_endpoint_id_fkey'
            columns: ['endpoint_id']
            isOneToOne: false
            referencedRelation: 'livetv_playback_endpoints'
            referencedColumns: ['id']
          },
        ]
      }
      livetv_epg_sources: {
        Row: {
          id: string
          slug: string
          name: string
          epg_type: string
          source_url: string | null
          enabled: boolean
          status: string
          config: Json
          description: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          slug: string
          name: string
          epg_type?: string
          source_url?: string | null
          enabled?: boolean
          status?: string
          config?: Json
          description?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          slug?: string
          name?: string
          epg_type?: string
          source_url?: string | null
          enabled?: boolean
          status?: string
          config?: Json
          description?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      livetv_epg_channel_mappings: {
        Row: {
          id: string
          epg_source_id: string
          channel_id: string
          epg_channel_id: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          epg_source_id: string
          channel_id: string
          epg_channel_id: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          epg_source_id?: string
          channel_id?: string
          epg_channel_id?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'livetv_epg_channel_mappings_epg_source_id_fkey'
            columns: ['epg_source_id']
            isOneToOne: false
            referencedRelation: 'livetv_epg_sources'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'livetv_epg_channel_mappings_channel_id_fkey'
            columns: ['channel_id']
            isOneToOne: false
            referencedRelation: 'livetv_channels'
            referencedColumns: ['id']
          },
        ]
      }
      // Added by 20261121000000_livetv_epg_guide_data.sql — Phase 3 of the
      // Unified Live TV project: parsed XMLTV programme windows keyed by the
      // guide's own channel identity; absolute UTC instants (timestamptz);
      // idempotent via (epg_source_id, epg_channel_id, start_at, end_at);
      // FK cascade into livetv_epg_sources only. Guide data — never playback.
      livetv_epg_programmes: {
        Row: {
          id: string
          epg_source_id: string
          epg_channel_id: string
          start_at: string
          end_at: string
          title: string
          sub_title: string | null
          description: string | null
          category: string | null
          icon_url: string | null
          language: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          epg_source_id: string
          epg_channel_id: string
          start_at: string
          end_at: string
          title: string
          sub_title?: string | null
          description?: string | null
          category?: string | null
          icon_url?: string | null
          language?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          epg_source_id?: string
          epg_channel_id?: string
          start_at?: string
          end_at?: string
          title?: string
          sub_title?: string | null
          description?: string | null
          category?: string | null
          icon_url?: string | null
          language?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'livetv_epg_programmes_epg_source_id_fkey'
            columns: ['epg_source_id']
            isOneToOne: false
            referencedRelation: 'livetv_epg_sources'
            referencedColumns: ['id']
          },
        ]
      }
      // Added by 20261122000000_livetv_refresh_history.sql — Phase 7 of the
      // Unified Live TV project: append-only persistent refresh history (one
      // row per refresh attempt; scheduled or manual trigger). Admin-only via
      // RLS; NO foreign keys (history survives source deletion; the subject
      // slug snapshot keeps diagnostics readable). Diagnostic text is
      // writer-sanitized and CHECK-bounded — never credentials, signed URLs
      // or raw provider payloads. Operational history — never playback,
      // catalogue, guide or admin-CRUD state.
      livetv_refresh_history: {
        Row: {
          id: string
          subject_kind: string
          subject_id: string
          subject_slug: string
          operation: string
          trigger_type: string
          correlation_id: string
          attempt_count: number
          status: string
          imported_count: number
          updated_count: number
          skipped_count: number
          error_count: number
          error_category: string | null
          error_message: string | null
          duration_ms: number
          started_at: string
          finished_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          subject_kind: string
          subject_id: string
          subject_slug: string
          operation: string
          trigger_type: string
          correlation_id: string
          attempt_count?: number
          status: string
          imported_count?: number
          updated_count?: number
          skipped_count?: number
          error_count?: number
          error_category?: string | null
          error_message?: string | null
          duration_ms?: number
          started_at?: string
          finished_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          subject_kind?: string
          subject_id?: string
          subject_slug?: string
          operation?: string
          trigger_type?: string
          correlation_id?: string
          attempt_count?: number
          status?: string
          imported_count?: number
          updated_count?: number
          skipped_count?: number
          error_count?: number
          error_category?: string | null
          error_message?: string | null
          duration_ms?: number
          started_at?: string
          finished_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      // Added by 20261004000000_unified_downloader_global_order.sql.
      // FINAL TASK (unified Mavero Downloader): the ONE canonical global
      // source order spanning BOTH unified-downloader source kinds:
      //   addon:<uuid>              (Stremio add-on row id)
      //   extension:<canonicalKey>  (cloudstream:/nuvio: internal name)
      // Positions are 1-based, kept dense by set_downloader_source_position.
      // Admin-only via RLS (CS-1 posture); read deterministically (positioned
      // first, then unpositioned addons, then unpositioned extensions).
      downloader_source_order: {
        Row: {
          source_key: string
          position: number
          updated_at: string
        }
        Insert: {
          source_key: string
          position: number
          updated_at?: string
        }
        Update: {
          source_key?: string
          position?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      // Added by 20260915000000_download_providers.sql.
      // Sanitized public view of enabled download providers.
      download_providers_public: {
        Row: {
          id: string
          name: string
          slug: string
          description: string | null
          icon: string | null
          enabled: boolean
          is_default: boolean
          ordering: number
          supports_movie: boolean
          supports_tv: boolean
          movie_url_template: string | null
          tv_url_template: string | null
          // Added by 20261007000000_download_provider_type.sql.
          type: string
        }
        Insert: {
          id: string
          name: string
          slug: string
          description?: string | null
          icon?: string | null
          enabled: boolean
          is_default: boolean
          ordering: number
          supports_movie: boolean
          supports_tv: boolean
          movie_url_template?: string | null
          tv_url_template?: string | null
          type: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          description?: string | null
          icon?: string | null
          enabled?: boolean
          is_default?: boolean
          ordering?: number
          supports_movie?: boolean
          supports_tv?: boolean
          movie_url_template?: string | null
          tv_url_template?: string | null
          type?: string
        }
        Relationships: []
      }
    }
    Functions: {
      is_admin: { Args: never; Returns: boolean }
      refresh_streaming_public_config: { Args: never; Returns: undefined }
      // Added by 20260915000000_download_providers.sql.
      bump_download_providers_config_version: { Args: never; Returns: undefined }
      remove_favorite: {
        Args: {
          p_content_id: string
          p_content_type: string
          p_deleted_at?: string
          p_favorite_key: string
        }
        Returns: boolean
      }
      // Added by 20260912000000_batch_remove_favorites.sql.
      // Atomic batch removal of favorites + their watch_progress + tombstones.
      // Returns one row per input identity with ok/error so the caller can
      // report partial results honestly.
      batch_remove_favorites: {
        Args: { p_items: unknown }
        Returns: {
          content_type: string | null
          content_id: string | null
          ok: boolean | null
          error: string | null
        }[]
      }
      // Added by 20260922000000_phase3_watch_history_retention.sql.
      // SECURITY DEFINER function: prunes watch_history rows older than
      // the retention window. Returns the count of deleted rows.
      prune_old_watch_history: {
        Args: { retention_days: number }
        Returns: number
      }
      // Added by 20260925000000_phase6_provider_health_atomicity.sql.
      // SECURITY DEFINER function: atomically records a successful resolution
      // for a (provider_id, source_id) pair. Eliminates the READ-MODIFY-WRITE
      // race condition in the previous loadRow+upsertRow pattern.
      record_provider_health_success: {
        Args: { p_provider_id: string; p_source_id: string; p_checked_at?: string }
        Returns: undefined
      }
      // Added by 20260925000000_phase6_provider_health_atomicity.sql.
      // SECURITY DEFINER function: atomically records a transient failure
      // for a (provider_id, source_id) pair. Increments counters and sets
      // cooldown state in a single atomic UPDATE.
      record_provider_health_failure: {
        Args: { p_provider_id: string; p_source_id: string; p_failure_type: string; p_checked_at?: string }
        Returns: undefined
      }
      // Added by 20260929000000_device_pairing_claim_rpc.sql and REPLACED
      // by 20261003000000_device_pairing_exchange_lease.sql (old signature
      // (text, timestamptz) was dropped — the lease state machine needs a
      // different arg list; CREATE OR REPLACE would have created an
      // overload and PostgREST call ambiguity).
      //
      // SECURITY DEFINER function: atomically claims an approved (or
      // lease-EXPIRED exchanging) pairing request with a short lease.
      //
      // State machine: pending → approved → exchanging (lease) →
      // consumed | failed. Unlike the 20260929 version, the claim does
      // NOT consume the row and does NOT clear exchange_code — the
      // credential must survive a recoverable verifyOtp failure so the
      // TV can retry (release_device_pairing_exchange flips the row
      // back to approved; a crashed exchangeer's lease expiry allows a
      // takeover claim).
      //
      // The OLD exchange_code is captured via SELECT ... FOR UPDATE
      // (PostgREST's UPDATE ... RETURNING only yields NEW values).
      // Enforces p_max_attempts — beyond the cap the pairing is marked
      // 'failed' (terminal, credential cleared).
      //
      // Returns: at most one row { id, exchange_code, exchange_attempts }.
      //   - Winner: id = pairing row id, exchange_code = stored OTP.
      //   - Loser / not-eligible / attempts-exhausted: empty result set.
      claim_device_pairing: {
        Args: { p_secret_hash: string; p_lease_ms?: number; p_max_attempts?: number; p_now?: string }
        Returns: {
          id: string | null
          exchange_code: string | null
          exchange_attempts: number | null
        }[]
      }
      // Added by 20261003000000_device_pairing_exchange_lease.sql.
      // SECURITY DEFINER function: exchanging → consumed. Called by the
      // exchange endpoint AFTER verifyOtp succeeded AND the session
      // cookies were written. Clears exchange_code + lease in the same
      // atomic UPDATE. p_pairing_id binds the completion to the exact
      // claim cycle the caller won. Returns the row id, or empty when
      // the row was not in 'exchanging' for this caller.
      complete_device_pairing: {
        Args: { p_secret_hash: string; p_pairing_id: string; p_now?: string }
        Returns: {
          id: string | null
        }[]
      }
      // Added by 20261003000000_device_pairing_exchange_lease.sql.
      // SECURITY DEFINER function: exchanging → approved (safe
      // recovery). Called when verifyOtp failed WITHOUT consuming the
      // credential (transient network/5xx). The stored credential is
      // KEPT so the same one-time token can be retried. Never used
      // when GoTrue reports the token expired/invalid — that path is
      // fail_device_pairing (replay of a consumed credential must be
      // impossible). Returns the row id, or empty when not eligible.
      release_device_pairing_exchange: {
        Args: { p_secret_hash: string; p_pairing_id: string }
        Returns: {
          id: string | null
        }[]
      }
      // Added by 20261003000000_device_pairing_exchange_lease.sql.
      // SECURITY DEFINER function: exchanging → failed (terminal).
      // Called when the credential is definitively dead (GoTrue
      // otp_expired / invalid) or cookie establishment failed after a
      // successful verification (the token is consumed — retry can
      // never succeed). Clears the credential. Returns the row id, or
      // empty when not eligible.
      fail_device_pairing: {
        Args: { p_secret_hash: string; p_pairing_id: string; p_now?: string }
        Returns: {
          id: string | null
        }[]
      }
      // Added by 20260930000000_register_device_session_rpc.sql.
      // SECURITY DEFINER function: atomically registers or heartbeats
      // a device session. Closes the TOCTOU race between the hook's
      // isSessionRevoked() check and the previous registerCurrentSession()
      // SELECT-then-INSERT pattern.
      //
      // Why this exists: the unique partial index on
      // (user_id, supabase_session_id) WHERE revoked_at IS NULL means
      // a revoked row is EXCLUDED from the index — so a separate
      // INSERT after revocation would NOT violate the constraint and
      // would resurrect the revoked session. This RPC uses
      // SELECT ... FOR UPDATE to lock the row regardless of revoked_at
      // state, then either heartbeats (active), no-ops (revoked —
      // returns empty), or INSERTs (first-time).
      //
      // Returns: at most one row with the session fields + a
      // `registered` flag (true=INSERT, false=heartbeat/no-op,
      // empty result = session is revoked, do not resurrect).
      register_device_session: {
        Args: {
          p_user_id: string
          p_supabase_session_id: string
          p_device_id: string
          p_device_type: string
          p_device_name: string
          p_browser: string | null
          p_os: string | null
          p_platform: string | null
          p_ip_hash: string | null
          p_heartbeat_interval_ms?: number
          p_now?: string
        }
        Returns: {
          id: string | null
          user_id: string | null
          supabase_session_id: string | null
          device_id: string | null
          device_type: string | null
          device_name: string | null
          browser: string | null
          os: string | null
          platform: string | null
          ip_hash: string | null
          created_at: string | null
          last_seen_at: string | null
          revoked_at: string | null
          registered: boolean | null
        }[]
      }
      // Added by 20261002000000_phaseF_set_addon_link_types_rpc.sql.
      // Phase F §8: atomic merge of capabilities.downloaderLinkTypes.
      // SECURITY INVOKER — RLS still applies; only is_admin() callers
      // can mutate. Preserves all other capability keys via jsonb_set.
      set_addon_link_types: {
        Args: { p_addon_id: string; p_link_types: unknown }
        Returns: undefined
      }
      // Added by 20260926150000_source_badge_icon_reorder.sql.
      // Task 13: ATOMIC category source reorder. SECURITY DEFINER with an
      // explicit is_admin() check; validates the full assignment set and
      // renumbers to dense 0..N-1 inside one transaction (the
      // unique(category_id, ordering) constraint makes sequential updates
      // unsafe). Returns the number of assignments in the category.
      reorder_category_sources: {
        Args: { p_category_id: string; p_ordered_source_ids: string[] }
        Returns: number
      }
      // Added by 20260926150000_source_badge_icon_reorder.sql.
      // Task 13: ABSOLUTE addon position (1-based). SECURITY DEFINER with an
      // explicit is_admin() check and an advisory lock serializing reorder
      // operations; rejects out-of-range positions and renumbers 0..N-1.
      set_addon_position: {
        Args: { p_addon_id: string; p_position: number }
        Returns: number
      }
      // Added by 20261004000000_unified_downloader_global_order.sql.
      // FINAL TASK: ATOMIC absolute global source position (1-based, spans
      // add-ons AND extensions in ONE namespace). SECURITY DEFINER with an
      // explicit is_admin() check + advisory lock; validates the position
      // range, renumbers densely 1..N in one statement, and resyncs
      // streaming_addons.ordering to the addon-relative ranks for addon:*
      // moves. Returns the final position of the moved source.
      set_downloader_source_position: {
        Args: { p_source_key: string; p_position: number }
        Returns: number
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

