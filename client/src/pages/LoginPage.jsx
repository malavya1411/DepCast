import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { consumePostLoginNext, useAuth } from '../context/AuthContext.jsx';
import { sanitizeNextPath } from '../utils/authRedirect.js';

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, loading, isAuthConfigured, signInWithGitHub } = useAuth();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const requestedNext = sanitizeNextPath(searchParams.get('next'), '/projects');

  useEffect(() => {
    if (!loading && user) {
      const target = searchParams.get('next') ? requestedNext : consumePostLoginNext();
      navigate(target, { replace: true });
    }
  }, [user, loading, navigate, requestedNext, searchParams]);

  async function handleSignIn() {
    setError('');
    setBusy(true);
    try {
      await signInWithGitHub(requestedNext);
    } catch (err) {
      setError(err?.message || 'Could not start GitHub sign-in.');
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 space-y-5">
      <div className="space-y-2 text-center">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Sign in to DepCast</h1>
        <p className="text-sm text-slate-600">
          Save scans as projects so they stay available after anonymous scan links expire in 30 days.
        </p>
      </div>

      {!isAuthConfigured ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
          GitHub sign-in is not configured in this environment yet. You can still run anonymous scans without signing in.
        </div>
      ) : (
        <button
          type="button"
          onClick={handleSignIn}
          disabled={busy || loading}
          className="inline-flex w-full items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {busy ? 'Redirecting to GitHub…' : 'Continue with GitHub'}
        </button>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm text-rose-800">
          {error}
        </div>
      )}

      <p className="text-xs text-slate-500">
        DepCast requests <strong>no repository access</strong>. Signing in stores only your email and basic GitHub profile.
      </p>

      <div className="text-center">
        <Link to="/" className="text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900">
          Continue without signing in
        </Link>
      </div>
    </div>
  );
}
