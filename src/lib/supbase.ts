import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl =
  typeof import.meta !== "undefined" && import.meta.env
    ? String(import.meta.env.VITE_SUPABASE_URL || "").trim()
    : "";

const supabaseAnonKey =
  typeof import.meta !== "undefined" && import.meta.env
    ? String(
        import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
          import.meta.env.VITE_SUPABASE_ANON_KEY ||
          ""
      ).trim()
    : "";

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;