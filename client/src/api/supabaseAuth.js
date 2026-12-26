// Public Supabase client lazy-loader used ONLY for GitHub sign-in and session management.
// Uses VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (public anon key only).
// NEVER put the service-role key in client code, and NEVER query DB tables here.
// Dynamic import keeps @supabase/supabase-js out of the main bundle for anonymous users.

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isAuthConfigured = Boolean(url && anonKey);

let clientPromise = null;

export function hasPendingAuthOrSession() {
  if (!isAuthConfigured || typeof window === 'undefined') return false;
  const search = window.location.search || '';
  const hash = window.location.hash || '';
  if (/[?&#](code|access_token|refresh_token|error)=/.test(search + hash)) return true;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i) || '';
      if (k.startsWith('sb-') && k.endsWith('-auth-token')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function getSupabaseAuth() {
  if (!isAuthConfigured) return Promise.resolve(null);
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(url, anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    );
  }
  return clientPromise;
}
