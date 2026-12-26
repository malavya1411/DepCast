import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Button from '../components/Button.jsx';
import Notice from '../components/Notice.jsx';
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
    <div className="mx-auto max-w-md space-y-5 rounded-lg border border-dc-border bg-white p-6 sm:p-7">
      <div className="space-y-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-dc-ink">Sign in to DepCast</h1>
        <p className="text-sm leading-relaxed text-dc-ink-secondary">
          Save scans as projects so they stay available after anonymous scan links expire in 30 days.
        </p>
      </div>

      {!isAuthConfigured ? (
        <Notice tone="warning">
          GitHub sign-in is not configured in this environment yet. You can still run anonymous scans without signing in.
        </Notice>
      ) : (
        <Button
          type="button"
          variant="primary"
          size="lg"
          onClick={handleSignIn}
          disabled={busy || loading}
          className="w-full"
        >
          {busy ? 'Redirecting to GitHub…' : 'Continue with GitHub'}
        </Button>
      )}

      {error && (
        <Notice tone="error">{error}</Notice>
      )}

      <p className="text-xs leading-relaxed text-dc-ink-muted">
        DepCast requests <strong className="font-semibold text-dc-ink">no repository access</strong>. Signing in stores only your email and basic GitHub profile.
      </p>

      <div className="border-t border-dc-border pt-4 text-center">
        <Link
          to="/"
          className="rounded-sm text-sm font-medium text-dc-ink-secondary underline underline-offset-2 hover:text-dc-ink"
        >
          Continue without signing in
        </Link>
      </div>
    </div>
  );
}
