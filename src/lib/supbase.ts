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

// Capture the redirect before Supabase consumes the code or removes the hash.
function isAuthRedirect() {
  if (typeof window === 'undefined') return false;
  const { pathname, searchParams, hash } = new URL(window.location.href);
  const fragment = new URLSearchParams(hash.slice(1));
  return pathname === '/auth/callback' ||
    (pathname === '/' && (searchParams.has('code') ||
      (!fragment.has('type') && fragment.has('access_token') && fragment.has('refresh_token'))));
}

export const isSupabaseAuthRedirect = isAuthRedirect();

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;