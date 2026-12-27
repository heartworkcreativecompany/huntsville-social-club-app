// TEMPORARY: Replace this file with generated types from the Supabase dashboard
// (Project Settings → API → Generate types) or the Supabase CLI
// (`supabase gen types typescript --project-id <id> > lib/database.types.ts`).

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          email: string | null
          full_name: string | null
          given_name: string | null
          family_name: string | null
          role: string | null
          created_at: string | null
          updated_at: string | null
          contact_email: string | null
          show_contact_email: boolean
          verified_phone_e164: string | null
          phone_verified_at: string | null
          sms_marketing_opt_in: boolean
          sms_marketing_opt_in_at: string | null
          sms_marketing_consent_version: string | null
          sms_marketing_consent_source: string | null
          sms_marketing_consent_phone_e164: string | null
          sms_marketing_opted_out_at: string | null
          essential_email_acknowledged: boolean
          essential_email_acknowledged_at: string | null
          essential_email_acknowledgement_source: string | null
          essential_email_acknowledgement_version: string | null
          email_marketing_opt_in: boolean
          email_marketing_opt_in_at: string | null
          email_marketing_consent_source: string | null
          email_marketing_consent_version: string | null
          email_marketing_opted_out_at: string | null
          identity_verification_status: string
          identity_verification_session_id: string | null
          identity_verified_at: string | null
          identity_verification_last_error: string | null
          identity_verification_provider: string | null
          identity_verification_event_at: string | null
          application_status: string
          membership_intent: string | null
          application_draft: Json | null
          application_submitted_at: string | null
          application_reviewed_at: string | null
          verified_at: string | null
          admin_review_notes: string | null
          location_area: string | null
          referral_source: string | null
          verification_state: Json
          approval_gates: Json
          locality_confirmation: Json
          premium_verification: Json
          membership_billing: Json
          discovery_intent: string | null
          location_city: string | null
          location_zip: string | null
          birth_year: number | null
          discovery_interests: string[]
          discovery_industry: string | null
          connections_open_to: string[]
          connection_intents: string[]
          compatibility_questionnaire: Json | null
          compatibility_completed_at: string | null
          compatibility_updated_at: string | null
          age: number | null
          preferred_match_age_min: number | null
          preferred_match_age_max: number | null
          wants_curated_matches: boolean
          curated_matches_paused_at: string | null
          curated_matches_pause_reason: string | null
          dating_connection_enabled_at: string | null
          dating_connection_removed_at: string | null
          messaging_entitlement_lost_at: string | null
          messaging_entitlement_restored_at: string | null
          last_match_generation_at: string | null
          last_match_review_at: string | null
          profile_pending_revision: Json | null
          profile_revision_status: string
          profile_revision_submitted_at: string | null
          profile_revision_reviewed_at: string | null
          profile_revision_admin_notes: string | null
          profile_revision_history: Json | null
          messaging_suspended_at: string | null
          messaging_suspension_reason: string | null
          messaging_suspended_by: string | null
          removed_at: string | null
        }
        Insert: {
          id: string
          email?: string | null
          full_name?: string | null
          given_name?: string | null
          family_name?: string | null
          role?: string | null
          created_at?: string | null
          updated_at?: string | null
          application_status?: string
          membership_intent?: string | null
          application_draft?: Json | null
          application_submitted_at?: string | null
          application_reviewed_at?: string | null
          verified_at?: string | null
          admin_review_notes?: string | null
          location_area?: string | null
          referral_source?: string | null
          contact_email?: string | null
          show_contact_email?: boolean
          verified_phone_e164?: string | null
          phone_verified_at?: string | null
          sms_marketing_opt_in?: boolean
          sms_marketing_opt_in_at?: string | null
          sms_marketing_consent_version?: string | null
          sms_marketing_consent_source?: string | null
          sms_marketing_consent_phone_e164?: string | null
          sms_marketing_opted_out_at?: string | null
          essential_email_acknowledged?: boolean
          essential_email_acknowledged_at?: string | null
          essential_email_acknowledgement_source?: string | null
          essential_email_acknowledgement_version?: string | null
          email_marketing_opt_in?: boolean
          email_marketing_opt_in_at?: string | null
          email_marketing_consent_source?: string | null
          email_marketing_consent_version?: string | null
          email_marketing_opted_out_at?: string | null
          identity_verification_status?: string
          identity_verification_session_id?: string | null
          identity_verified_at?: string | null
          identity_verification_last_error?: string | null
          identity_verification_provider?: string | null
          identity_verification_event_at?: string | null
          verification_state?: Json
          approval_gates?: Json
          locality_confirmation?: Json
          premium_verification?: Json
          membership_billing?: Json
          discovery_intent?: string | null
          location_city?: string | null
          location_zip?: string | null
          birth_year?: number | null
          discovery_interests?: string[]
          discovery_industry?: string | null
          connections_open_to?: string[]
          connection_intents?: string[]
          compatibility_questionnaire?: Json | null
          compatibility_completed_at?: string | null
          compatibility_updated_at?: string | null
          age?: number | null
          preferred_match_age_min?: number | null
          preferred_match_age_max?: number | null
          wants_curated_matches?: boolean
          curated_matches_paused_at?: string | null
          curated_matches_pause_reason?: string | null
          dating_connection_enabled_at?: string | null
          dating_connection_removed_at?: string | null
          messaging_entitlement_lost_at?: string | null
          messaging_entitlement_restored_at?: string | null
          last_match_generation_at?: string | null
          last_match_review_at?: string | null
          profile_pending_revision?: Json | null
          profile_revision_status?: string
          profile_revision_submitted_at?: string | null
          profile_revision_reviewed_at?: string | null
          profile_revision_admin_notes?: string | null
          profile_revision_history?: Json | null
          messaging_suspended_at?: string | null
          messaging_suspension_reason?: string | null
          messaging_suspended_by?: string | null
          removed_at?: string | null
        }
        Update: {
          id?: string
          email?: string | null
          full_name?: string | null
          given_name?: string | null
          family_name?: string | null
          role?: string | null
          created_at?: string | null
          updated_at?: string | null
          application_status?: string
          membership_intent?: string | null
          application_draft?: Json | null
          application_submitted_at?: string | null
          application_reviewed_at?: string | null
          verified_at?: string | null
          admin_review_notes?: string | null
          location_area?: string | null
          referral_source?: string | null
          contact_email?: string | null
          show_contact_email?: boolean
          verified_phone_e164?: string | null
          phone_verified_at?: string | null
          sms_marketing_opt_in?: boolean
          sms_marketing_opt_in_at?: string | null
          sms_marketing_consent_version?: string | null
          sms_marketing_consent_source?: string | null
          sms_marketing_consent_phone_e164?: string | null
          sms_marketing_opted_out_at?: string | null
          essential_email_acknowledged?: boolean
          essential_email_acknowledged_at?: string | null
          essential_email_acknowledgement_source?: string | null
          essential_email_acknowledgement_version?: string | null
          email_marketing_opt_in?: boolean
          email_marketing_opt_in_at?: string | null
          email_marketing_consent_source?: string | null
          email_marketing_consent_version?: string | null
          email_marketing_opted_out_at?: string | null
          identity_verification_status?: string
          identity_verification_session_id?: string | null
          identity_verified_at?: string | null
          identity_verification_last_error?: string | null
          identity_verification_provider?: string | null
          identity_verification_event_at?: string | null
          verification_state?: Json
          approval_gates?: Json
          locality_confirmation?: Json
          premium_verification?: Json
          membership_billing?: Json
          discovery_intent?: string | null
          location_city?: string | null
          location_zip?: string | null
          birth_year?: number | null
          discovery_interests?: string[]
          discovery_industry?: string | null
          connections_open_to?: string[]
          connection_intents?: string[]
          compatibility_questionnaire?: Json | null
          compatibility_completed_at?: string | null
          compatibility_updated_at?: string | null
          age?: number | null
          preferred_match_age_min?: number | null
          preferred_match_age_max?: number | null
          wants_curated_matches?: boolean
          curated_matches_paused_at?: string | null
          curated_matches_pause_reason?: string | null
          dating_connection_enabled_at?: string | null
          dating_connection_removed_at?: string | null
          messaging_entitlement_lost_at?: string | null
          messaging_entitlement_restored_at?: string | null
          last_match_generation_at?: string | null
          last_match_review_at?: string | null
          profile_pending_revision?: Json | null
          profile_revision_status?: string
          profile_revision_submitted_at?: string | null
          profile_revision_reviewed_at?: string | null
          profile_revision_admin_notes?: string | null
          profile_revision_history?: Json | null
          messaging_suspended_at?: string | null
          messaging_suspension_reason?: string | null
          messaging_suspended_by?: string | null
          removed_at?: string | null
        }
        Relationships: []
      }
      removed_member_emails: {
        Row: {
          id: string
          email_normalized: string
          profile_id: string | null
          removed_at: string
          removed_by: string | null
        }
        Insert: {
          id?: string
          email_normalized: string
          profile_id?: string | null
          removed_at?: string
          removed_by?: string | null
        }
        Update: {
          id?: string
          email_normalized?: string
          profile_id?: string | null
          removed_at?: string
          removed_by?: string | null
        }
        Relationships: []
      }
      member_removal_records: {
        Row: {
          id: string
          profile_id: string
          removed_at: string
          removed_by: string | null
          reason_category: string
          internal_note: string | null
          stripe_result: string | null
          auth_result: string | null
          restored_at: string | null
          restored_by: string | null
          restore_note: string | null
        }
        Insert: {
          id?: string
          profile_id: string
          removed_at?: string
          removed_by?: string | null
          reason_category: string
          internal_note?: string | null
          stripe_result?: string | null
          auth_result?: string | null
          restored_at?: string | null
          restored_by?: string | null
          restore_note?: string | null
        }
        Update: {
          id?: string
          profile_id?: string
          removed_at?: string
          removed_by?: string | null
          reason_category?: string
          internal_note?: string | null
          stripe_result?: string | null
          auth_result?: string | null
          restored_at?: string | null
          restored_by?: string | null
          restore_note?: string | null
        }
        Relationships: []
      }
      curated_match_batches: {
        Row: {
          id: string
          user_id: string
          status: string
          scheduled_for: string
          delivered_at: string | null
          match_count: number
          cancellation_reason: string | null
          created_at: string
          generation_source: string | null
          empty_reason: string | null
          top_candidate_score: number | null
          notification_status: string | null
          notification_sent_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          status?: string
          scheduled_for: string
          delivered_at?: string | null
          match_count?: number
          cancellation_reason?: string | null
          created_at?: string
          generation_source?: string | null
          empty_reason?: string | null
          top_candidate_score?: number | null
          notification_status?: string | null
          notification_sent_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          status?: string
          scheduled_for?: string
          delivered_at?: string | null
          match_count?: number
          cancellation_reason?: string | null
          created_at?: string
          generation_source?: string | null
          empty_reason?: string | null
          top_candidate_score?: number | null
          notification_status?: string | null
          notification_sent_at?: string | null
        }
        Relationships: []
      }
      curated_match_recommendations: {
        Row: {
          id: string
          batch_id: string
          user_id: string
          recommended_user_id: string
          compatibility_score: number
          score_breakdown: Json
          status: string
          created_at: string
          expires_at: string | null
          lifecycle_updated_at: string
        }
        Insert: {
          id?: string
          batch_id: string
          user_id: string
          recommended_user_id: string
          compatibility_score: number
          score_breakdown?: Json
          status?: string
          created_at?: string
          expires_at?: string | null
          lifecycle_updated_at?: string
        }
        Update: {
          id?: string
          batch_id?: string
          user_id?: string
          recommended_user_id?: string
          compatibility_score?: number
          score_breakdown?: Json
          status?: string
          created_at?: string
          expires_at?: string | null
          lifecycle_updated_at?: string
        }
        Relationships: []
      }
      friendship_questionnaires: {
        Row: {
          user_id: string
          version: number
          answers: Json
          status: string
          completed_at: string | null
          updated_at: string
          created_at: string
        }
        Insert: {
          user_id: string
          version: number
          answers?: Json
          status?: string
          completed_at?: string | null
          updated_at?: string
          created_at?: string
        }
        Update: {
          user_id?: string
          version?: number
          answers?: Json
          status?: string
          completed_at?: string | null
          updated_at?: string
          created_at?: string
        }
        Relationships: []
      }
      friendship_match_batches: {
        Row: {
          id: string
          user_id: string
          status: string
          match_count: number
          created_at: string
          delivered_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          status?: string
          match_count?: number
          created_at?: string
          delivered_at?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          status?: string
          match_count?: number
          created_at?: string
          delivered_at?: string | null
        }
        Relationships: []
      }
      friendship_match_recommendations: {
        Row: {
          id: string
          batch_id: string
          user_id: string
          recommended_user_id: string
          compatibility_score: number
          score_breakdown: Json
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          batch_id: string
          user_id: string
          recommended_user_id: string
          compatibility_score: number
          score_breakdown?: Json
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          batch_id?: string
          user_id?: string
          recommended_user_id?: string
          compatibility_score?: number
          score_breakdown?: Json
          status?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      member_vouches: {
        Row: {
          id: string
          voucher_id: string
          vouchee_id: string
          vouch_type: string
          relationship_context: string
          note: string | null
          status: string
          created_at: string
          updated_at: string
          moderated_at: string | null
          moderated_by: string | null
          moderation_reason: string | null
        }
        Insert: {
          id?: string
          voucher_id: string
          vouchee_id: string
          vouch_type: string
          relationship_context: string
          note?: string | null
          status?: string
          created_at?: string
          updated_at?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
        }
        Update: {
          id?: string
          voucher_id?: string
          vouchee_id?: string
          vouch_type?: string
          relationship_context?: string
          note?: string | null
          status?: string
          created_at?: string
          updated_at?: string
          moderated_at?: string | null
          moderated_by?: string | null
          moderation_reason?: string | null
        }
        Relationships: []
      }
      recognition_badges: {
        Row: {
          slug: string
          public_label: string
          public_description: string
          display_order: number
          active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          slug: string
          public_label: string
          public_description: string
          display_order: number
          active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          slug?: string
          public_label?: string
          public_description?: string
          display_order?: number
          active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      member_recognition_badge_awards: {
        Row: {
          id: string
          user_id: string
          badge_slug: string
          awarded_at: string
          awarded_by: string
          admin_note: string | null
          revoked_at: string | null
          revoked_by: string | null
        }
        Insert: {
          id?: string
          user_id: string
          badge_slug: string
          awarded_at?: string
          awarded_by: string
          admin_note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Update: {
          id?: string
          user_id?: string
          badge_slug?: string
          awarded_at?: string
          awarded_by?: string
          admin_note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
        }
        Relationships: []
      }
      didit_webhook_events: {
        Row: {
          event_key: string
          received_at: string
        }
        Insert: {
          event_key: string
          received_at?: string
        }
        Update: {
          event_key?: string
          received_at?: string
        }
        Relationships: []
      }
      in_person_identity_verifications: {
        Row: {
          id: string
          profile_id: string
          method: string
          status: string
          source: string
          approved_by: string | null
          approved_at: string | null
          reconciled_at: string | null
          note: string | null
          revoked_at: string | null
          revoked_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          profile_id: string
          method?: string
          status: string
          source: string
          approved_by?: string | null
          approved_at?: string | null
          reconciled_at?: string | null
          note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          profile_id?: string
          method?: string
          status?: string
          source?: string
          approved_by?: string | null
          approved_at?: string | null
          reconciled_at?: string | null
          note?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      membership_access_overrides: {
        Row: {
          id: string
          user_id: string
          tier: string
          starts_at: string
          expires_at: string | null
          reason: string | null
          granted_by: string
          revoked_at: string | null
          revoked_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          tier: string
          starts_at?: string
          expires_at?: string | null
          reason?: string | null
          granted_by: string
          revoked_at?: string | null
          revoked_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          tier?: string
          starts_at?: string
          expires_at?: string | null
          reason?: string | null
          granted_by?: string
          revoked_at?: string | null
          revoked_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      member_member_blocks: {
        Row: {
          id: string
          blocker_id: string
          blocked_member_id: string
          created_at: string
        }
        Insert: {
          id?: string
          blocker_id: string
          blocked_member_id: string
          created_at?: string
        }
        Update: {
          id?: string
          blocker_id?: string
          blocked_member_id?: string
          created_at?: string
        }
        Relationships: []
      }
      member_conversation_reports: {
        Row: {
          id: string
          reporter_id: string
          conversation_id: string
          reported_member_id: string | null
          reason: string
          details: string | null
          status: string
          created_at: string
          admin_notes: string | null
          admin_reviewed_at: string | null
          reviewed_by: string | null
        }
        Insert: {
          id?: string
          reporter_id: string
          conversation_id: string
          reported_member_id?: string | null
          reason: string
          details?: string | null
          status?: string
          created_at?: string
          admin_notes?: string | null
          admin_reviewed_at?: string | null
          reviewed_by?: string | null
        }
        Update: {
          id?: string
          reporter_id?: string
          conversation_id?: string
          reported_member_id?: string | null
          reason?: string
          details?: string | null
          status?: string
          created_at?: string
          admin_notes?: string | null
          admin_reviewed_at?: string | null
          reviewed_by?: string | null
        }
        Relationships: []
      }
      moderation_actions: {
        Row: {
          id: string
          actor_id: string | null
          target_member_id: string | null
          action_type: string
          source_type: string | null
          source_id: string | null
          reason: string | null
          details: string | null
          created_at: string
        }
        Insert: {
          id?: string
          actor_id?: string | null
          target_member_id?: string | null
          action_type: string
          source_type?: string | null
          source_id?: string | null
          reason?: string | null
          details?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          actor_id?: string | null
          target_member_id?: string | null
          action_type?: string
          source_type?: string | null
          source_id?: string | null
          reason?: string | null
          details?: string | null
          created_at?: string
        }
        Relationships: []
      }
      member_conversations: {
        Row: {
          id: string
          participant_a: string
          participant_b: string
          updated_at: string
          status: string
          initiated_by: string | null
          recommendation_id: string | null
          responded_at: string | null
          declined_at: string | null
          recontact_status: string | null
          recontact_requested_at: string | null
          recontact_requested_by: string | null
          recontact_note: string | null
          recontact_admin_actor_id: string | null
          recontact_admin_reviewed_at: string | null
          recontact_recipient_responded_at: string | null
        }
        Insert: {
          id?: string
          participant_a: string
          participant_b: string
          updated_at?: string
          status?: string
          initiated_by?: string | null
          recommendation_id?: string | null
          responded_at?: string | null
          declined_at?: string | null
          recontact_status?: string | null
          recontact_requested_at?: string | null
          recontact_requested_by?: string | null
          recontact_note?: string | null
          recontact_admin_actor_id?: string | null
          recontact_admin_reviewed_at?: string | null
          recontact_recipient_responded_at?: string | null
        }
        Update: {
          id?: string
          participant_a?: string
          participant_b?: string
          updated_at?: string
          status?: string
          initiated_by?: string | null
          recommendation_id?: string | null
          responded_at?: string | null
          declined_at?: string | null
          recontact_status?: string | null
          recontact_requested_at?: string | null
          recontact_requested_by?: string | null
          recontact_note?: string | null
          recontact_admin_actor_id?: string | null
          recontact_admin_reviewed_at?: string | null
          recontact_recipient_responded_at?: string | null
        }
        Relationships: []
      }
      member_notifications: {
        Row: {
          id: string
          user_id: string
          type: string
          title: string
          body: string | null
          href: string
          read_at: string | null
          metadata: Json
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          type: string
          title: string
          body?: string | null
          href: string
          read_at?: string | null
          metadata?: Json
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          type?: string
          title?: string
          body?: string | null
          href?: string
          read_at?: string | null
          metadata?: Json
          created_at?: string
        }
        Relationships: []
      }
      member_messages: {
        Row: {
          id: string
          conversation_id: string
          sender_id: string
          body: string
          read_at: string | null
          created_at: string
          is_system: boolean
        }
        Insert: {
          id?: string
          conversation_id: string
          sender_id: string
          body: string
          read_at?: string | null
          created_at?: string
          is_system?: boolean
        }
        Update: {
          id?: string
          conversation_id?: string
          sender_id?: string
          body?: string
          read_at?: string | null
          created_at?: string
          is_system?: boolean
        }
        Relationships: []
      }
      member_intro_requests: {
        Row: {
          id: string
          requester_id: string
          target_member_id: string | null
          kind: string
          note: string | null
          status: string
          created_at: string
          recommendation_id: string | null
          admin_notes: string | null
          admin_reviewed_at: string | null
          conversation_id: string | null
        }
        Insert: {
          id?: string
          requester_id: string
          target_member_id?: string | null
          kind?: string
          note?: string | null
          status?: string
          created_at?: string
          recommendation_id?: string | null
          admin_notes?: string | null
          admin_reviewed_at?: string | null
          conversation_id?: string | null
        }
        Update: {
          id?: string
          requester_id?: string
          target_member_id?: string | null
          kind?: string
          note?: string | null
          status?: string
          created_at?: string
          recommendation_id?: string | null
          admin_notes?: string | null
          admin_reviewed_at?: string | null
          conversation_id?: string | null
        }
        Relationships: []
      }
      events: {
        Row: {
          id: string
          owner_id: string
          title: string
          description: string | null
          location: string | null
          starts_at: string
          ends_at: string | null
          visibility: string
          status: string
          event_type: string
          fee_cents: number | null
          sponsorship_eligible: boolean
          priority_rsvp_opens_at: string | null
          general_rsvp_opens_at: string | null
          attendance_max: number | null
          cover_image_url: string | null
          rsvp_question: string | null
          rsvp_question_required: boolean
          listed_publicly: boolean
          primary_host_id: string | null
          payment_provider: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_id: string
          title: string
          description?: string | null
          location?: string | null
          starts_at: string
          ends_at?: string | null
          visibility?: string
          status?: string
          event_type?: string
          fee_cents?: number | null
          sponsorship_eligible?: boolean
          priority_rsvp_opens_at?: string | null
          general_rsvp_opens_at?: string | null
          attendance_max?: number | null
          cover_image_url?: string | null
          rsvp_question?: string | null
          rsvp_question_required?: boolean
          listed_publicly?: boolean
          primary_host_id?: string | null
          payment_provider?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_id?: string
          title?: string
          description?: string | null
          location?: string | null
          starts_at?: string
          ends_at?: string | null
          visibility?: string
          status?: string
          event_type?: string
          fee_cents?: number | null
          sponsorship_eligible?: boolean
          priority_rsvp_opens_at?: string | null
          general_rsvp_opens_at?: string | null
          attendance_max?: number | null
          cover_image_url?: string | null
          rsvp_question?: string | null
          rsvp_question_required?: boolean
          listed_publicly?: boolean
          primary_host_id?: string | null
          payment_provider?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_additional_hosts: {
        Row: {
          event_id: string
          profile_id: string
          sort_order: number
          created_at: string
        }
        Insert: {
          event_id: string
          profile_id: string
          sort_order: number
          created_at?: string
        }
        Update: {
          event_id?: string
          profile_id?: string
          sort_order?: number
          created_at?: string
        }
        Relationships: []
      }
      guest_event_registrations: {
        Row: {
          id: string
          event_id: string
          full_name: string
          email: string
          status: string
          amount_cents: number
          currency: string
          rsvp_answer: string | null
          stripe_checkout_session_id: string | null
          stripe_payment_intent_id: string | null
          expires_at: string | null
          paid_at: string | null
          confirmation_code: string | null
          confirmed_at: string | null
          admission_source: string | null
          amount_paid_cents: number | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          event_id: string
          full_name: string
          email: string
          status?: string
          amount_cents: number
          currency?: string
          rsvp_answer?: string | null
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          expires_at?: string | null
          paid_at?: string | null
          confirmation_code?: string | null
          confirmed_at?: string | null
          admission_source?: string | null
          amount_paid_cents?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          event_id?: string
          full_name?: string
          email?: string
          status?: string
          amount_cents?: number
          currency?: string
          rsvp_answer?: string | null
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          expires_at?: string | null
          paid_at?: string | null
          confirmation_code?: string | null
          confirmed_at?: string | null
          admission_source?: string | null
          amount_paid_cents?: number | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_ticket_emails: {
        Row: {
          id: string
          registration_kind: string
          registration_id: string
          email_type: string
          status: string
          attempts: number
          claim_token: string | null
          lease_expires_at: string | null
          next_attempt_at: string | null
          resend_message_id: string | null
          sent_at: string | null
          last_error: string | null
          credits_remaining: number | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          registration_kind: string
          registration_id: string
          email_type: string
          status?: string
          attempts?: number
          claim_token?: string | null
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          resend_message_id?: string | null
          sent_at?: string | null
          last_error?: string | null
          credits_remaining?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          registration_kind?: string
          registration_id?: string
          email_type?: string
          status?: string
          attempts?: number
          claim_token?: string | null
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          resend_message_id?: string | null
          sent_at?: string | null
          last_error?: string | null
          credits_remaining?: number | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_sponsorships: {
        Row: {
          id: string
          event_id: string
          sponsor_user_id: string | null
          sponsor_id: string | null
          business_name: string
          contact_email: string | null
          status: string
          amount_cents: number
          ticket_count: number
          stripe_checkout_session_id: string | null
          stripe_payment_intent_id: string | null
          logo_url: string | null
          notes: string | null
          sort_order: number
          created_at: string
          updated_at: string
          paid_at: string | null
          approved_at: string | null
        }
        Insert: {
          id?: string
          event_id: string
          sponsor_user_id?: string | null
          sponsor_id?: string | null
          business_name?: string
          contact_email?: string | null
          status?: string
          amount_cents?: number
          ticket_count?: number
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          logo_url?: string | null
          notes?: string | null
          sort_order?: number
          created_at?: string
          updated_at?: string
          paid_at?: string | null
          approved_at?: string | null
        }
        Update: {
          id?: string
          event_id?: string
          sponsor_user_id?: string | null
          sponsor_id?: string | null
          business_name?: string
          contact_email?: string | null
          status?: string
          amount_cents?: number
          ticket_count?: number
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
          logo_url?: string | null
          notes?: string | null
          sort_order?: number
          created_at?: string
          updated_at?: string
          paid_at?: string | null
          approved_at?: string | null
        }
        Relationships: []
      }
      sponsors: {
        Row: {
          id: string
          business_name: string
          contact_email: string | null
          logo_url: string | null
          website_url: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_name: string
          contact_email?: string | null
          logo_url?: string | null
          website_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_name?: string
          contact_email?: string | null
          logo_url?: string | null
          website_url?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      event_sponsors: {
        Row: {
          id: string
          event_id: string
          sponsor_id: string
          sort_order: number
          created_at: string
        }
        Insert: {
          id?: string
          event_id: string
          sponsor_id: string
          sort_order?: number
          created_at?: string
        }
        Update: {
          id?: string
          event_id?: string
          sponsor_id?: string
          sort_order?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'event_sponsors_event_id_fkey'
            columns: ['event_id']
            isOneToOne: false
            referencedRelation: 'events'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'event_sponsors_sponsor_id_fkey'
            columns: ['sponsor_id']
            isOneToOne: false
            referencedRelation: 'sponsors'
            referencedColumns: ['id']
          },
        ]
      }
      business_listings: {
        Row: {
          id: string
          owner_id: string
          business_name: string
          description: string
          industry: string
          category: string
          website_url: string | null
          contact_email: string | null
          phone: string | null
          city: string | null
          club_offer: string
          header_image_url: string | null
          status: string
          admin_notes: string | null
          created_at: string
          updated_at: string
          submitted_at: string | null
          reviewed_at: string | null
        }
        Insert: {
          id?: string
          owner_id: string
          business_name: string
          description?: string
          industry?: string
          category?: string
          website_url?: string | null
          contact_email?: string | null
          phone?: string | null
          city?: string | null
          club_offer?: string
          header_image_url?: string | null
          status?: string
          admin_notes?: string | null
          created_at?: string
          updated_at?: string
          submitted_at?: string | null
          reviewed_at?: string | null
        }
        Update: {
          id?: string
          owner_id?: string
          business_name?: string
          description?: string
          industry?: string
          category?: string
          website_url?: string | null
          contact_email?: string | null
          phone?: string | null
          city?: string | null
          club_offer?: string
          header_image_url?: string | null
          status?: string
          admin_notes?: string | null
          created_at?: string
          updated_at?: string
          submitted_at?: string | null
          reviewed_at?: string | null
        }
        Relationships: []
      }
      event_attendees: {
        Row: {
          id: string
          event_id: string
          user_id: string
          status: string
          created_at: string | null
          updated_at: string
          registration_method: string | null
          payment_status: string | null
          entitlement_cycle_id: string | null
          credit_consumed: boolean
          registered_at: string | null
          cancelled_at: string | null
          credit_returned: boolean
          guest_name: string | null
          guest_invite_consumed: boolean
          rsvp_answer: string | null
          confirmation_code: string | null
          confirmed_at: string | null
          admission_source: string | null
          amount_paid_cents: number | null
        }
        Insert: {
          id?: string
          event_id: string
          user_id: string
          status?: string
          created_at?: string | null
          updated_at?: string
          registration_method?: string | null
          payment_status?: string | null
          entitlement_cycle_id?: string | null
          credit_consumed?: boolean
          registered_at?: string | null
          cancelled_at?: string | null
          credit_returned?: boolean
          guest_name?: string | null
          guest_invite_consumed?: boolean
          rsvp_answer?: string | null
          confirmation_code?: string | null
          confirmed_at?: string | null
          admission_source?: string | null
          amount_paid_cents?: number | null
        }
        Update: {
          id?: string
          event_id?: string
          user_id?: string
          status?: string
          created_at?: string | null
          updated_at?: string
          registration_method?: string | null
          payment_status?: string | null
          entitlement_cycle_id?: string | null
          credit_consumed?: boolean
          registered_at?: string | null
          cancelled_at?: string | null
          credit_returned?: boolean
          guest_name?: string | null
          guest_invite_consumed?: boolean
          rsvp_answer?: string | null
          confirmation_code?: string | null
          confirmed_at?: string | null
          admission_source?: string | null
          amount_paid_cents?: number | null
        }
        Relationships: []
      }
      event_rsvp_pending_answers: {
        Row: {
          event_id: string
          user_id: string
          rsvp_answer: string
          created_at: string
          updated_at: string
        }
        Insert: {
          event_id: string
          user_id: string
          rsvp_answer: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          event_id?: string
          user_id?: string
          rsvp_answer?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      membership_entitlement_cycles: {
        Row: {
          id: string
          user_id: string
          product_tier: string
          period_start: string
          period_end: string
          credits_granted: number | null
          credits_used: number
          guest_invites_granted: number
          guest_invites_used: number
          circle_social_credits_granted: number | null
          circle_social_credits_used: number
          is_active: boolean
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          product_tier: string
          period_start: string
          period_end: string
          credits_granted?: number | null
          credits_used?: number
          guest_invites_granted?: number
          guest_invites_used?: number
          circle_social_credits_granted?: number | null
          circle_social_credits_used?: number
          is_active?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          product_tier?: string
          period_start?: string
          period_end?: string
          credits_granted?: number | null
          credits_used?: number
          guest_invites_granted?: number
          guest_invites_used?: number
          circle_social_credits_granted?: number | null
          circle_social_credits_used?: number
          is_active?: boolean
          created_at?: string
        }
        Relationships: []
      }
      event_registration_ledger: {
        Row: {
          id: string
          user_id: string
          event_id: string
          action: string
          registration_method: string | null
          entitlement_cycle_id: string | null
          credit_delta: number
          metadata: Json
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          event_id: string
          action: string
          registration_method?: string | null
          entitlement_cycle_id?: string | null
          credit_delta?: number
          metadata?: import('./database.types').Json
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          event_id?: string
          action?: string
          registration_method?: string | null
          entitlement_cycle_id?: string | null
          credit_delta?: number
          metadata?: import('./database.types').Json
          created_at?: string
        }
        Relationships: []
      }
      stripe_webhook_events: {
        Row: {
          event_id: string
          event_type: string
          processed_at: string
        }
        Insert: {
          event_id: string
          event_type: string
          processed_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          processed_at?: string
        }
        Relationships: []
      }
      square_webhook_events: {
        Row: {
          event_id: string
          event_type: string
          processed_at: string
        }
        Insert: {
          event_id: string
          event_type: string
          processed_at?: string
        }
        Update: {
          event_id?: string
          event_type?: string
          processed_at?: string
        }
        Relationships: []
      }
      square_event_checkouts: {
        Row: {
          id: string
          square_order_id: string | null
          square_payment_link_id: string | null
          square_payment_id: string | null
          buyer_kind: string
          event_id: string | null
          user_id: string | null
          guest_registration_id: string | null
          expected_amount_cents: number
          currency: string
          location_id: string
          checkout_url: string | null
          idempotency_key: string
          status: string
          expires_at: string | null
          paid_at: string | null
          payment_link_deleted_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          square_order_id?: string | null
          square_payment_link_id?: string | null
          square_payment_id?: string | null
          buyer_kind: string
          event_id?: string | null
          user_id?: string | null
          guest_registration_id?: string | null
          expected_amount_cents: number
          currency?: string
          location_id: string
          checkout_url?: string | null
          idempotency_key: string
          status?: string
          expires_at?: string | null
          paid_at?: string | null
          payment_link_deleted_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          square_order_id?: string | null
          square_payment_link_id?: string | null
          square_payment_id?: string | null
          buyer_kind?: string
          event_id?: string | null
          user_id?: string | null
          guest_registration_id?: string | null
          expected_amount_cents?: number
          currency?: string
          location_id?: string
          checkout_url?: string | null
          idempotency_key?: string
          status?: string
          expires_at?: string | null
          paid_at?: string | null
          payment_link_deleted_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      email_marketing_sync: {
        Row: {
          id: string
          profile_id: string
          action: string
          status: string
          attempt_count: number
          next_attempt_at: string | null
          last_error: string | null
          lease_owner: string | null
          lease_expires_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          profile_id: string
          action: string
          status?: string
          attempt_count?: number
          next_attempt_at?: string | null
          last_error?: string | null
          lease_owner?: string | null
          lease_expires_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          profile_id?: string
          action?: string
          status?: string
          attempt_count?: number
          next_attempt_at?: string | null
          last_error?: string | null
          lease_owner?: string | null
          lease_expires_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      member_directory_profiles: {
        Row: {
          id: string
          full_name: string | null
          role: string | null
          created_at: string | null
          application_status: string | null
          membership_intent: string | null
          verified_at: string | null
          location_area: string | null
          contact_email: string | null
          show_contact_email: boolean | null
          discovery_intent: string | null
          discovery_interests: string[] | null
          discovery_industry: string | null
          connection_intents: string[] | null
          connections_open_to: string[] | null
          public_profile: Json | null
          profile_checks_approved: boolean | null
          removed_at: string | null
        }
        Relationships: []
      }
      member_profiles: {
        Row: Omit<
          Database['public']['Tables']['profiles']['Row'],
          | 'email'
          | 'essential_email_acknowledged'
          | 'essential_email_acknowledged_at'
          | 'essential_email_acknowledgement_source'
          | 'essential_email_acknowledgement_version'
          | 'email_marketing_opt_in'
          | 'email_marketing_opt_in_at'
          | 'email_marketing_consent_source'
          | 'email_marketing_consent_version'
          | 'email_marketing_opted_out_at'
        >
        Relationships: []
      }
      member_public_recognition_badges: {
        Row: {
          user_id: string
          badge_slug: string
          public_label: string
          display_order: number
        }
        Relationships: []
      }
    }
    Functions: {
      assign_event_hosts: {
        Args: {
          target_event_id: string
          next_primary_host_id: string | null
          next_additional_host_ids: string[]
        }
        Returns: undefined
      }
      create_event_with_hosts: {
        Args: {
          title: string
          location: string | null
          starts_at: string
          description: string | null
          ends_at: string | null
          event_type: string
          status: string
          sponsorship_eligible: boolean
          attendance_max: number | null
          cover_image_url: string | null
          rsvp_question: string | null
          rsvp_question_required: boolean
          listed_publicly: boolean
          fee_cents: number | null
          priority_rsvp_opens_at: string | null
          general_rsvp_opens_at: string | null
          next_primary_host_id: string | null
          next_additional_host_ids: string[]
        }
        Returns: string
      }
      update_event_with_hosts: {
        Args: {
          target_event_id: string
          title: string
          location: string | null
          starts_at: string
          description: string | null
          ends_at: string | null
          attendance_max: number | null
          cover_image_url: string | null
          apply_cover_image: boolean
          rsvp_question: string | null
          rsvp_question_required: boolean
          listed_publicly: boolean
          event_type: string
          status: string
          sponsorship_eligible: boolean
          fee_cents: number | null
          priority_rsvp_opens_at: string | null
          general_rsvp_opens_at: string | null
          next_primary_host_id: string | null
          next_additional_host_ids: string[]
        }
        Returns: undefined
      }
      profile_has_accepted_identity: {
        Args: { check_user_id: string }
        Returns: boolean
      }
      record_in_person_identity_verification: {
        Args: { target_profile_id: string; confirmed: boolean }
        Returns: Json
      }
      revoke_in_person_identity_verification: {
        Args: { target_profile_id: string; reason: string }
        Returns: Json
      }
      apply_membership_billing_sync: {
        Args: {
          p_user_id: string
          p_billing: Json
          p_event_created: number
        }
        Returns: Json
      }
      replace_membership_entitlement_cycle: {
        Args: {
          p_user_id: string
          p_product_tier: string
          p_period_start: string
          p_period_end: string
          p_credits_granted: number
          p_guest_invites_granted: number
          p_circle_social_credits_granted: number | null
        }
        Returns: Json
      }
      withdraw_email_marketing: {
        Args: Record<string, never>
        Returns: undefined
      }
      set_own_email_marketing_preference: {
        Args: { opt_in: boolean }
        Returns: string
      }
      commit_email_marketing_opt_in: {
        Args: { target_id: string; checked_at: string }
        Returns: string
      }
      apply_resend_contact_unsubscribe: {
        Args: { target_email: string; provider_event_id: string }
        Returns: string
      }
      record_resend_webhook_delivery: {
        Args: { provider_event_id: string; provider_event_type: string }
        Returns: string
      }
      reconcile_provider_marketing_resubscribe: {
        Args: {
          target_email: string
          provider_event_id: string
          provider_event_type: string
        }
        Returns: string
      }
      recheck_email_marketing_sync: {
        Args: { target_job_id: string }
        Returns: {
          job_id: string
          profile_id: string
          action: string
          decision: string
          recipient_email: string | null
          given_name: string | null
          family_name: string | null
          application_first_name: string | null
          application_last_name: string | null
        }[]
      }
      claim_ensure_contact_jobs: {
        Args: { limit_count: number; target_profile_id?: string | null }
        Returns: {
          id: string
          profile_id: string
          action: string
          attempt_count: number
          lease_owner: string
          lease_expires_at: string
        }[]
      }
      requeue_ensure_contact: {
        Args: { target_profile_id: string }
        Returns: string
      }
      claim_email_marketing_sync_jobs: {
        Args: { limit_count: number; target_profile_id?: string | null }
        Returns: {
          id: string
          profile_id: string
          action: string
          attempt_count: number
          lease_owner: string
          lease_expires_at: string
        }[]
      }
      finish_email_marketing_sync_job: {
        Args: {
          target_job_id: string
          owner_token: string
          next_status: string
          error_code: string | null
          retry_at: string | null
        }
        Returns: boolean
      }
      event_taken_seat_count: {
        Args: { p_event_id: string }
        Returns: number
      }
      reserve_guest_event_seat: {
        Args: {
          p_event_id: string
          p_full_name: string
          p_email: string
          p_rsvp_answer: string | null
          p_hold_minutes: number
        }
        Returns: Json
      }
      confirm_event_admission: {
        Args: {
          p_registration_kind: string
          p_event_id: string
          p_user_id: string | null
          p_registration_id: string | null
          p_admission_source: string
          p_amount_paid_cents: number | null
          p_payment_status: string | null
          p_credits_remaining: number | null
        }
        Returns: Json
      }
      claim_event_ticket_email: {
        Args: { p_id: string; p_lease_seconds: number }
        Returns: Json
      }
      finish_event_ticket_email: {
        Args: {
          p_id: string
          p_claim_token: string
          p_succeeded: boolean
          p_resend_message_id: string | null
          p_last_error: string | null
        }
        Returns: Json
      }
      load_event_ticket_email_context: {
        Args: { p_id: string; p_claim_token: string }
        Returns: Json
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
