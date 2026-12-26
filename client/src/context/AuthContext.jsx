import React, { createContext, useContext, useEffect, useState } from 'react';
import { getSupabaseAuth, hasPendingAuthOrSession, isAuthConfigured } from '../api/supabaseAuth.js';
import { sanitizeNextPath } from '../utils/authRedirect.js';

const AuthContext = createContext({
  user: null,
  session: null,
  accessToken: null,
  loading: false,
  isAuthConfigured: false,
  signInWithGitHub: async () => {},
  signOut: async () => {},
});

const NEXT_STORAGE_KEY = 'depcast_post_login_next';

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(() => hasPendingAuthOrSession());

  useEffect(() => {
    if (!hasPendingAuthOrSession()) return undefined;

    let active = true;
    let subscription = null;

    getSupabaseAuth().then(client => {
      if (!client || !active) {
        if (active) setLoading(false);
        return;
      }

      client.auth.getSession().then(({ data }) => {
        if (!active) return;
        setSession(data?.session || null);
        setLoading(false);
      });

      const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
        if (!active) return;
        setSession(nextSession || null);
        setLoading(false);
      });
      subscription = listener?.subscription || null;
    });

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  async function signInWithGitHub(nextPath = '/projects') {
    const client = await getSupabaseAuth();
    if (!client) throw new Error('GitHub sign-in is not configured.');
    const safeNext = sanitizeNextPath(nextPath, '/projects');
    sessionStorage.setItem(NEXT_STORAGE_KEY, safeNext);
    const redirectTo = `${window.location.origin}/login`;

    const { error } = await client.auth.signInWithOAuth({
      provider: 'github',
      options: {
        redirectTo,
        // Identity-only: explicitly NO repository access scope.
        scopes: 'read:user user:email',
      },
    });
    if (error) throw error;
  }

  async function signOut() {
    const client = await getSupabaseAuth();
    if (client) await client.auth.signOut();
    setSession(null);
  }

  const value = {
    user: session?.user || null,
    session,
    accessToken: session?.access_token || null,
    loading,
    isAuthConfigured,
    signInWithGitHub,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}

export function consumePostLoginNext() {
  const stored = sessionStorage.getItem(NEXT_STORAGE_KEY);
  sessionStorage.removeItem(NEXT_STORAGE_KEY);
  return sanitizeNextPath(stored, '/projects');
}
