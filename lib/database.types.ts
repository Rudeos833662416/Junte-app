// Generated from live Supabase schema (project cymhbwgxmezrwofkbdqz)
// Do not edit by hand — regenerate when migrations change.

export type Json =
  | string | number | boolean | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      activities: {
        Row: {
          id: string
          recipient_id: string
          actor_id: string
          type: string
          checkin_id: number | null
          venue_id: number | null
          message: string
          created_at: string
          read_at: string | null
          reaction: string | null
          reaction_emoji: string | null
          story_id: number | null
          friendship_id: number | null
          official_post_id: string | null
          direct_message_id: string | null
          comment_id: string | null
        }
        Insert: {
          id?: string
          recipient_id: string
          actor_id: string
          type: string
          checkin_id?: number | null
          venue_id?: number | null
          message: string
          created_at?: string
          read_at?: string | null
          reaction?: string | null
          reaction_emoji?: string | null
          story_id?: number | null
          friendship_id?: number | null
          official_post_id?: string | null
          direct_message_id?: string | null
          comment_id?: string | null
        }
        Update: {
          id?: string
          recipient_id?: string
          actor_id?: string
          type?: string
          checkin_id?: number | null
          venue_id?: number | null
          message?: string
          created_at?: string
          read_at?: string | null
          reaction?: string | null
          reaction_emoji?: string | null
          story_id?: number | null
          friendship_id?: number | null
          official_post_id?: string | null
          direct_message_id?: string | null
          comment_id?: string | null
        }
        Relationships: []
      }
      checkins: {
        Row: {
          id: number
          user_id: string
          venue_id: number | null
          status: string
          note: string | null
          created_at: string
          expires_at: string | null
          is_active: boolean
          visibility: string
          excluded_user_ids: string[]
          allowed_user_ids: string[]
        }
        Insert: {
          id?: number
          user_id: string
          venue_id: number | null
          status?: string
          note?: string | null
          created_at?: string
          expires_at?: string | null
          is_active?: boolean
          visibility?: string
          excluded_user_ids?: string[]
          allowed_user_ids?: string[]
        }
        Update: {
          id?: number
          user_id?: string
          venue_id?: number | null
          status?: string
          note?: string | null
          created_at?: string
          expires_at?: string | null
          is_active?: boolean
          visibility?: string
          excluded_user_ids?: string[]
          allowed_user_ids?: string[]
        }
        Relationships: []
      }
      close_friends: {
        Row: { owner_id: string; friend_id: string; created_at: string }
        Insert: { owner_id: string; friend_id: string; created_at?: string }
        Update: { owner_id?: string; friend_id?: string; created_at?: string }
        Relationships: []
      }
      direct_messages: {
        Row: {
          id: string
          sender_id: string
          recipient_id: string
          body: string
          story_id: number | null
          kind: string
          reply_to_message_id: string | null
          audio_path: string | null
          duration_ms: number | null
          created_at: string
          read_at: string | null
          delivered_at: string | null
          client_message_id: string | null
          media_path: string | null
          media_type: string | null
          edited_at: string | null
          deleted_at: string | null
          reactions: Record<string, string>
          location_payload: Record<string, unknown> | null
          trim_start_ms: number | null
          trim_end_ms: number | null
          is_muted: boolean
          overlay_text: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          sender_id: string
          recipient_id: string
          body: string
          story_id?: number | null
          kind?: string
          reply_to_message_id?: string | null
          audio_path?: string | null
          duration_ms?: number | null
          created_at?: string
          read_at?: string | null
          delivered_at?: string | null
          client_message_id?: string | null
          media_path?: string | null
          media_type?: string | null
          edited_at?: string | null
          deleted_at?: string | null
          reactions?: Record<string, string>
          location_payload?: Record<string, unknown> | null
          trim_start_ms?: number | null
          trim_end_ms?: number | null
          is_muted?: boolean
          overlay_text?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          sender_id?: string
          recipient_id?: string
          body?: string
          story_id?: number | null
          kind?: string
          reply_to_message_id?: string | null
          audio_path?: string | null
          duration_ms?: number | null
          created_at?: string
          read_at?: string | null
          delivered_at?: string | null
          client_message_id?: string | null
          media_path?: string | null
          media_type?: string | null
          edited_at?: string | null
          deleted_at?: string | null
          reactions?: Record<string, string>
          location_payload?: Record<string, unknown> | null
          trim_start_ms?: number | null
          trim_end_ms?: number | null
          is_muted?: boolean
          overlay_text?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      friendships: {
        Row: {
          id: number
          user_id: string
          friend_id: string
          status: string
          created_at: string
          request_message: string | null
          blocked_by: string | null
        }
        Insert: {
          id?: number
          user_id: string
          friend_id: string
          status?: string
          created_at?: string
          request_message?: string | null
        }
        Update: {
          id?: number
          user_id?: string
          friend_id?: string
          status?: string
          created_at?: string
          request_message?: string | null
        }
        Relationships: []
      }
      official_posts: {
        Row: {
          id: string
          created_by: string
          media_url: string
          media_type: string
          caption: string | null
          created_at: string
          media_width: number | null
          media_height: number | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          created_by: string
          media_url: string
          media_type?: string
          caption?: string | null
          created_at?: string
          media_width?: number | null
          media_height?: number | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          created_by?: string
          media_url?: string
          media_type?: string
          caption?: string | null
          created_at?: string
          media_width?: number | null
          media_height?: number | null
          deleted_at?: string | null
        }
        Relationships: []
      }
      official_post_comments: {
        Row: {
          id: string
          post_id: string
          user_id: string
          body: string
          created_at: string
          parent_comment_id: string | null
          edited_at: string | null
        }
        Insert: {
          id?: string
          post_id: string
          user_id: string
          body: string
          created_at?: string
          parent_comment_id?: string | null
          edited_at?: string | null
        }
        Update: {
          id?: string
          post_id?: string
          user_id?: string
          body?: string
          created_at?: string
          parent_comment_id?: string | null
          edited_at?: string | null
        }
        Relationships: []
      }
      official_post_likes: {
        Row: { post_id: string; user_id: string; created_at: string }
        Insert: { post_id: string; user_id: string; created_at?: string }
        Update: { post_id?: string; user_id?: string; created_at?: string }
        Relationships: []
      }
      official_post_comment_reactions: {
        Row: { comment_id: string; user_id: string; reaction: string; created_at?: string }
        Insert: { comment_id: string; user_id: string; reaction?: string; created_at?: string }
        Update: { comment_id?: string; user_id?: string; reaction?: string; created_at?: string }
        Relationships: []
      }
      profiles: {
        Row: {
          id: string
          name: string | null
          email: string | null
          avatar_url: string | null
          created_at: string
          updated_at: string
          cover_url: string | null
          is_public: boolean
          discoverable_nearby: boolean
          location_sharing: boolean
          last_name_changed_at: string | null
          bio: string | null
          push_token: string | null
          username: string | null
          is_admin: boolean
          onboarding_completed: boolean
        }
        Insert: {
          id: string
          name?: string | null
          email?: string | null
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
          cover_url?: string | null
          is_public?: boolean
          discoverable_nearby?: boolean
          location_sharing?: boolean
          last_name_changed_at?: string | null
          bio?: string | null
          push_token?: string | null
          username?: string | null
          is_admin?: boolean
          onboarding_completed?: boolean
        }
        Update: {
          id?: string
          name?: string | null
          email?: string | null
          avatar_url?: string | null
          created_at?: string
          updated_at?: string
          cover_url?: string | null
          is_public?: boolean
          discoverable_nearby?: boolean
          location_sharing?: boolean
          last_name_changed_at?: string | null
          bio?: string | null
          push_token?: string | null
          username?: string | null
          is_admin?: boolean
          onboarding_completed?: boolean
        }
        Relationships: []
      }
      profile_locations: {
        Row: { user_id: string; latitude: number; longitude: number; updated_at: string }
        Insert: { user_id: string; latitude: number; longitude: number; updated_at?: string }
        Update: { user_id?: string; latitude?: number; longitude?: number; updated_at?: string }
        Relationships: []
      }
      push_tokens: {
        Row: {
          id: number
          user_id: string
          installation_id: string
          expo_push_token: string
          platform: string | null
          created_at: string
          updated_at: string
          fcm_token: string | null
        }
        Insert: {
          id?: number
          user_id: string
          installation_id: string
          expo_push_token: string
          platform?: string | null
          created_at?: string
          updated_at?: string
          fcm_token?: string | null
        }
        Update: {
          id?: number
          user_id?: string
          installation_id?: string
          expo_push_token?: string
          platform?: string | null
          created_at?: string
          updated_at?: string
          fcm_token?: string | null
        }
        Relationships: []
      }
      stories: {
        Row: {
          id: number
          client_id: string | null
          user_id: string
          media_url: string | null
          media_type: string
          audio_url: string | null
          audio_name: string | null
          caption: string | null
          visibility: string
          created_at: string
          expires_at: string
          music_track_id: string | null
          music_title: string | null
          music_source: string | null
          music_license_url: string | null
          privacy: string
          excluded_user_ids: string[]
          included_user_ids: string[]
          text_content: string | null
          text_background_color: string | null
          text_font_family: string | null
          trim_start_sec: number
          trim_end_sec: number | null
          is_muted: boolean
        }
        Insert: {
          id?: number
          client_id?: string | null
          user_id: string
          media_url?: string | null
          media_type?: string
          audio_url?: string | null
          audio_name?: string | null
          caption?: string | null
          visibility?: string
          created_at?: string
          expires_at?: string
          music_track_id?: string | null
          music_title?: string | null
          music_source?: string | null
          music_license_url?: string | null
          privacy?: string
          excluded_user_ids?: string[]
          included_user_ids?: string[]
          text_content?: string | null
          text_background_color?: string | null
          text_font_family?: string | null
          trim_start_sec?: number
          trim_end_sec?: number | null
          is_muted?: boolean
        }
        Update: {
          id?: number
          client_id?: string | null
          user_id?: string
          media_url?: string | null
          media_type?: string
          audio_url?: string | null
          audio_name?: string | null
          caption?: string | null
          visibility?: string
          created_at?: string
          expires_at?: string
          music_track_id?: string | null
          music_title?: string | null
          music_source?: string | null
          music_license_url?: string | null
          privacy?: string
          excluded_user_ids?: string[]
          included_user_ids?: string[]
          text_content?: string | null
          text_background_color?: string | null
          text_font_family?: string | null
          trim_start_sec?: number
          trim_end_sec?: number | null
          is_muted?: boolean
        }
        Relationships: []
      }
      story_reactions: {
        Row: { id: string; story_id: number; user_id: string; emoji: string; created_at: string }
        Insert: { id?: string; story_id: number; user_id: string; emoji: string; created_at?: string }
        Update: { id?: string; story_id?: number; user_id?: string; emoji?: string; created_at?: string }
        Relationships: []
      }
      story_views: {
        Row: { id: string; story_id: number; viewer_id: string; viewed_at: string }
        Insert: { id?: string; story_id: number; viewer_id: string; viewed_at?: string }
        Update: { id?: string; story_id?: number; viewer_id?: string; viewed_at?: string }
        Relationships: []
      }
      venues: {
        Row: {
          id: number
          name: string
          address: string | null
          city: string | null
          latitude: number | null
          longitude: number | null
          created_at: string
          country: string | null
          source: string | null
          source_id: string | null
          updated_at: string
          admin_rank: number | null
          admin_photo_url: string | null
          description: string | null
          website_url: string | null
          facebook_url: string | null
          instagram_url: string | null
          tiktok_url: string | null
          whatsapp_number: string | null
          category: string
          opening_hours: string | null
          venue_status: string
          rating: number | null
          active_promotion: string | null
        }
        Insert: {
          id?: number
          name: string
          address?: string | null
          city?: string | null
          latitude?: number | null
          longitude?: number | null
          created_at?: string
          country?: string | null
          source?: string | null
          source_id?: string | null
          updated_at?: string
          admin_rank?: number | null
          admin_photo_url?: string | null
          description?: string | null
          website_url?: string | null
          facebook_url?: string | null
          instagram_url?: string | null
          tiktok_url?: string | null
          whatsapp_number?: string | null
          category?: string
          opening_hours?: string | null
          venue_status?: string
          rating?: number | null
          active_promotion?: string | null
        }
        Update: {
          id?: number
          name?: string
          address?: string | null
          city?: string | null
          latitude?: number | null
          longitude?: number | null
          created_at?: string
          country?: string | null
          source?: string | null
          source_id?: string | null
          updated_at?: string
          admin_rank?: number | null
          admin_photo_url?: string | null
          description?: string | null
          website_url?: string | null
          facebook_url?: string | null
          instagram_url?: string | null
          tiktok_url?: string | null
          whatsapp_number?: string | null
          category?: string
          opening_hours?: string | null
          venue_status?: string
          rating?: number | null
          active_promotion?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      public_profiles: {
        Row: {
          id: string
          name: string | null
          username: string | null
          avatar_url: string | null
          cover_url: string | null
          bio: string | null
          is_public: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      hide_conversation: { Args: { p_other: string }; Returns: number }
      set_user_blocked: { Args: { p_other: string; p_blocked: boolean }; Returns: string }
      get_story_viewers: {
        Args: { p_story_id: number }
        Returns: { viewer_id: string; name: string | null; avatar_url: string | null; viewed_at: string; emoji: string | null }[]
      }
      hide_direct_messages: {
        Args: { p_message_ids: string[] }
        Returns: number
      }
      upsert_push_token: {
        Args: {
          p_installation_id: string
          p_expo_push_token: string
          p_fcm_token?: string
          p_platform?: string
        }
        Returns: undefined
      }
      is_blocked_between: {
        Args: { p_left: string; p_right: string }
        Returns: boolean
      }
      get_map_activity: { Args: Record<string, never>; Returns: Json }
      start_my_checkin: {
        Args: {
          p_lat?: number
          p_lng?: number
          p_visibility?: string
          p_excluded_user_ids?: string[]
          p_allowed_user_ids?: string[]
        }
        Returns: Json
      }
      deactivate_my_checkin: { Args: { p_checkin_id: number }; Returns: undefined }
      publish_home_collage: { Args: { p_theme: string }; Returns: undefined }
      get_visible_profiles: {
        Args: { p_ids: string[] }
        Returns: { id: string; name: string | null; username?: string | null; avatar_url?: string | null }[]
      }
      find_nearby_profiles: {
        Args: { p_lat: number; p_lng: number; p_radius_km: number }
        Returns: Json
      }
      find_pin_at_toast: {
        Args: { p_lat: number; p_lng: number; p_radius_meters?: number }
        Returns: { id: number; name: string; distance_meters: number }[]
      }
      search_public_profiles: { Args: { p_query: string }; Returns: Json }
      purge_expired_stories: { Args: Record<string, never>; Returns: undefined }
      get_official_post_authors: { Args: { p_post_ids: string[] }; Returns: Json }
      get_official_post_comments_for_viewer: { Args: { p_post_id: string }; Returns: Json }
      get_official_post_counts: { Args: { p_post_ids: string[] }; Returns: Json }
      admin_soft_delete_official_post: { Args: { p_post_id: string }; Returns: Json }
      claim_notification_action_token: {
        Args: { p_token_hash: string; p_lease_id: string }
        Returns: Json
      }
      set_friendship_status: {
        Args: { p_friendship_id: number; p_status: string }
        Returns: Json
      }
      toggle_message_reaction: {
        Args: { p_message_id: string; p_emoji: string }
        Returns: Tables<"direct_messages">
      }
      get_inbox: {
        Args: { p_limit?: number }
        Returns: {
          other_id: string
          other_name: string | null
          other_avatar_url: string | null
          last_message_id: string
          last_body: string
          last_kind: string
          last_sender_id: string
          last_created_at: string
          last_deleted_at: string | null
          unread_count: number
        }[]
      }
      get_unread_summary: {
        Args: Record<string, never>
        Returns: { unread_conversations: number; unread_messages: number }[]
      }
    }
    Enums: Record<string, never>
  }
}

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"]
