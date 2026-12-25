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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      asset_master: {
        Row: {
          asset_class: Database["public"]["Enums"]["asset_class"]
          isin: string
          locked: boolean
          name: string | null
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          asset_class: Database["public"]["Enums"]["asset_class"]
          isin: string
          locked?: boolean
          name?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          asset_class?: Database["public"]["Enums"]["asset_class"]
          isin?: string
          locked?: boolean
          name?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          action: string
          actor: string | null
          at: string
          id: number
          new_data: Json | null
          old_data: Json | null
          row_id: string | null
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          row_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor?: string | null
          at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          row_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      corrections: {
        Row: {
          corrected_value: string | null
          created_at: string
          created_by: string | null
          id: number
          original_value: string | null
          reason: string | null
          scope_key: string
          stage: Database["public"]["Enums"]["correction_stage"]
          status: string
        }
        ComputedFields: never
        Insert: {
          corrected_value?: string | null
          created_at?: string
          created_by?: string | null
          id?: never
          original_value?: string | null
          reason?: string | null
          scope_key: string
          stage: Database["public"]["Enums"]["correction_stage"]
          status?: string
        }
        Update: {
          corrected_value?: string | null
          created_at?: string
          created_by?: string | null
          id?: never
          original_value?: string | null
          reason?: string | null
          scope_key?: string
          stage?: Database["public"]["Enums"]["correction_stage"]
          status?: string
        }
        Relationships: []
      }
      email_messages: {
        Row: {
          attachment_count: number
          gmail_message_id: string
          id: string
          imported_count: number
          note: string | null
          processed_at: string
          processed_by: string | null
          received_at: string | null
          sender: string | null
          status: Database["public"]["Enums"]["email_status"]
          subject: string | null
          thread_id: string | null
        }
        ComputedFields: never
        Insert: {
          attachment_count?: number
          gmail_message_id: string
          id?: string
          imported_count?: number
          note?: string | null
          processed_at?: string
          processed_by?: string | null
          received_at?: string | null
          sender?: string | null
          status: Database["public"]["Enums"]["email_status"]
          subject?: string | null
          thread_id?: string | null
        }
        Update: {
          attachment_count?: number
          gmail_message_id?: string
          id?: string
          imported_count?: number
          note?: string | null
          processed_at?: string
          processed_by?: string | null
          received_at?: string | null
          sender?: string | null
          status?: Database["public"]["Enums"]["email_status"]
          subject?: string | null
          thread_id?: string | null
        }
        Relationships: []
      }
      entities: {
        Row: {
          created_at: string
          created_by: string | null
          display_name: string
          household_id: string | null
          id: string
          relationship_manager: string | null
          type: Database["public"]["Enums"]["entity_type"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          display_name: string
          household_id?: string | null
          id?: string
          relationship_manager?: string | null
          type?: Database["public"]["Enums"]["entity_type"]
        }
        Update: {
          created_at?: string
          created_by?: string | null
          display_name?: string
          household_id?: string | null
          id?: string
          relationship_manager?: string | null
          type?: Database["public"]["Enums"]["entity_type"]
        }
        Relationships: [
          {
            foreignKeyName: "entities_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "entities"
            referencedColumns: ["id"]
          },
        ]
      }
      entity_aliases: {
        Row: {
          alias_key: string
          alias_raw: string
          created_at: string
          created_by: string | null
          entity_id: string
          id: number
          source: string | null
          status: Database["public"]["Enums"]["alias_status"]
        }
        ComputedFields: never
        Insert: {
          alias_key: string
          alias_raw: string
          created_at?: string
          created_by?: string | null
          entity_id: string
          id?: never
          source?: string | null
          status: Database["public"]["Enums"]["alias_status"]
        }
        Update: {
          alias_key?: string
          alias_raw?: string
          created_at?: string
          created_by?: string | null
          entity_id?: string
          id?: never
          source?: string | null
          status?: Database["public"]["Enums"]["alias_status"]
        }
        Relationships: [
          {
            foreignKeyName: "entity_aliases_entity_id_fkey"
            columns: ["entity_id"]
            isOneToOne: false
            referencedRelation: "entities"
            referencedColumns: ["id"]
          },
        ]
      }
      holdings_records: {
        Row: {
          admin_id: string | null
          approved_at: string | null
          approved_by: string | null
          as_of_date: string | null
          asset_class: Database["public"]["Enums"]["asset_class"]
          confidence: number | null
          contributions_cumulative: number | null
          contributions_period: number | null
          created_at: string
          currency: string | null
          distributions_cumulative: number | null
          distributions_period: number | null
          entity_id: string | null
          extracted_asset_class:
            | Database["public"]["Enums"]["asset_class"]
            | null
          extracted_nav: number | null
          flags: string[]
          fund_name: string | null
          id: string
          investor_name: string | null
          isin: string | null
          nav: number | null
          notes: string[]
          quantity: number | null
          raw_file_id: string | null
          source: Database["public"]["Enums"]["source_kind"]
          source_snippet: string | null
          stated_gain: number | null
          stated_return: number | null
          status: Database["public"]["Enums"]["record_status"]
          unfunded_commitment: number | null
          unit_price: number | null
        }
        ComputedFields: never
        Insert: {
          admin_id?: string | null
          approved_at?: string | null
          approved_by?: string | null
          as_of_date?: string | null
          asset_class?: Database["public"]["Enums"]["asset_class"]
          confidence?: number | null
          contributions_cumulative?: number | null
          contributions_period?: number | null
          created_at?: string
          currency?: string | null
          distributions_cumulative?: number | null
          distributions_period?: number | null
          entity_id?: string | null
          extracted_asset_class?:
            | Database["public"]["Enums"]["asset_class"]
            | null
          extracted_nav?: number | null
          flags?: string[]
          fund_name?: string | null
          id?: string
          investor_name?: string | null
          isin?: string | null
          nav?: number | null
          notes?: string[]
          quantity?: number | null
          raw_file_id?: string | null
          source: Database["public"]["Enums"]["source_kind"]
          source_snippet?: string | null
          stated_gain?: number | null
          stated_return?: number | null
          status?: Database["public"]["Enums"]["record_status"]
          unfunded_commitment?: number | null
          unit_price?: number | null
        }
        Update: {
          admin_id?: string | null
          approved_at?: string | null
          approved_by?: string | null
          as_of_date?: string | null
          asset_class?: Database["public"]["Enums"]["asset_class"]
          confidence?: number | null
          contributions_cumulative?: number | null
          contributions_period?: number | null
          created_at?: string
          currency?: string | null
          distributions_cumulative?: number | null
          distributions_period?: number | null
          entity_id?: string | null
          extracted_asset_class?:
            | Database["public"]["Enums"]["asset_class"]
            | null
          extracted_nav?: number | null
          flags?: string[]
          fund_name?: string | null
          id?: string
          investor_name?: string | null
          isin?: string | null
          nav?: number | null
          notes?: string[]
          quantity?: number | null
          raw_file_id?: string | null
          source?: Database["public"]["Enums"]["source_kind"]
          source_snippet?: string | null
          stated_gain?: number | null
          stated_return?: number | null
          status?: Database["public"]["Enums"]["record_status"]
          unfunded_commitment?: number | null
          unit_price?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "holdings_records_entity_id_fkey"
            columns: ["entity_id"]
            isOneToOne: false
            referencedRelation: "entities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "holdings_records_raw_file_id_fkey"
            columns: ["raw_file_id"]
            isOneToOne: false
            referencedRelation: "raw_files"
            referencedColumns: ["id"]
          },
        ]
      }
      raw_files: {
        Row: {
          email_message_id: string | null
          filename: string
          full_snapshot: boolean
          id: string
          note: string | null
          received_at: string
          sender: string | null
          sha256: string
          source: Database["public"]["Enums"]["source_kind"]
          statement_totals: Json | null
          status: string
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          email_message_id?: string | null
          filename: string
          full_snapshot?: boolean
          id?: string
          note?: string | null
          received_at?: string
          sender?: string | null
          sha256: string
          source: Database["public"]["Enums"]["source_kind"]
          statement_totals?: Json | null
          status?: string
          storage_path: string
        }
        Update: {
          email_message_id?: string | null
          filename?: string
          full_snapshot?: boolean
          id?: string
          note?: string | null
          received_at?: string
          sender?: string | null
          sha256?: string
          source?: Database["public"]["Enums"]["source_kind"]
          statement_totals?: Json | null
          status?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "raw_files_email_message_id_fkey"
            columns: ["email_message_id"]
            isOneToOne: false
            referencedRelation: "email_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          assigned_to: string | null
          created_at: string
          created_by: string | null
          details: string | null
          entity_id: string | null
          id: string
          kind: string
          raw_file_id: string | null
          status: Database["public"]["Enums"]["task_status"]
          title: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          entity_id?: string | null
          id?: string
          kind: string
          raw_file_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title: string
        }
        Update: {
          assigned_to?: string | null
          created_at?: string
          created_by?: string | null
          details?: string | null
          entity_id?: string | null
          id?: string
          kind?: string
          raw_file_id?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_entity_id_fkey"
            columns: ["entity_id"]
            isOneToOne: false
            referencedRelation: "entities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_raw_file_id_fkey"
            columns: ["raw_file_id"]
            isOneToOne: false
            referencedRelation: "raw_files"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      current_positions: {
        Row: {
          account_key: string | null
          admin_id: string | null
          as_of_date: string | null
          asset_key: string | null
          bank_snapshot_date: string | null
          contributions_cumulative: number | null
          currency: string | null
          distributions_cumulative: number | null
          effective_class: Database["public"]["Enums"]["asset_class"] | null
          entity_id: string | null
          extracted_asset_class:
            | Database["public"]["Enums"]["asset_class"]
            | null
          fund_name: string | null
          id: string | null
          isin: string | null
          lag_days: number | null
          nav: number | null
          not_in_latest_bank_file: boolean | null
          quantity: number | null
          source: Database["public"]["Enums"]["source_kind"] | null
          stated_gain: number | null
          stated_return: number | null
          suppressed: boolean | null
          unfunded_commitment: number | null
          unit_price: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "holdings_records_entity_id_fkey"
            columns: ["entity_id"]
            isOneToOne: false
            referencedRelation: "entities"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      can_write: { Args: Record<PropertyKey, never>; Returns: boolean }
      has_role: {
        Args: { _role: Database["public"]["Enums"]["app_role"] }
        Returns: boolean
      }
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
    }
    Enums: {
      alias_status: "confirmed" | "rejected" | "revoked"
      app_role: "admin" | "ops" | "rm" | "viewer"
      asset_class:
        | "bond"
        | "structured_note"
        | "fund_open"
        | "fund_closed"
        | "cash"
        | "unknown"
      correction_stage:
        | "extraction"
        | "entity_match"
        | "classification"
        | "dedup"
      email_status: "imported" | "no_attachment" | "unsupported" | "failed"
      entity_type: "person" | "company" | "trust" | "household"
      record_status: "pending_ops_review" | "flagged" | "approved" | "rejected"
      source_kind: "sanapir" | "apex" | "fund_report" | "email" | "manual"
      task_status: "open" | "done"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      alias_status: ["confirmed", "rejected", "revoked"],
      app_role: ["admin", "ops", "rm", "viewer"],
      asset_class: [
        "bond",
        "structured_note",
        "fund_open",
        "fund_closed",
        "cash",
        "unknown",
      ],
      correction_stage: [
        "extraction",
        "entity_match",
        "classification",
        "dedup",
      ],
      email_status: ["imported", "no_attachment", "unsupported", "failed"],
      entity_type: ["person", "company", "trust", "household"],
      record_status: ["pending_ops_review", "flagged", "approved", "rejected"],
      source_kind: ["sanapir", "apex", "fund_report", "email", "manual"],
      task_status: ["open", "done"],
    },
  },
} as const
