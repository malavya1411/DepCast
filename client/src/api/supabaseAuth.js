// Public Supabase client used ONLY for GitHub sign-in and session management.
// Uses VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (public anon key only).
// NEVER put the service-role key in client code, and NEVER query DB tables here.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isAuthConfigured = Boolean(url && anonKey);

export const supabaseAuth = isAuthConfigured
  ? createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
