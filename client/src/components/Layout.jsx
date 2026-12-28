import React from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import BackgroundDecor from './BackgroundDecor.jsx';

export default function Layout({ children }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isHome = location.pathname === '/';

  async function handleSignOut() {
    await signOut();
    navigate('/');
  }

  const navLinkCls = ({ isActive }) =>
    `inline-flex min-h-[36px] items-center border-b-2 px-1 text-sm font-medium transition-colors ${
      isActive
        ? 'border-dc-action text-dc-ink'
        : 'border-transparent text-dc-ink-secondary hover:border-dc-border-strong hover:text-dc-ink'
    }`;

  return (
    <div className="relative flex min-h-screen flex-col bg-dc-canvas text-dc-ink">
      <BackgroundDecor variant={isHome ? 'home' : 'default'} />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-dc-action focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-20 border-b border-dc-border bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-sm text-base font-semibold tracking-tight text-dc-ink"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-6 w-6 items-center justify-center rounded bg-dc-action font-mono text-[11px] font-bold text-white"
            >
              DC
            </span>
            <span>DepCast</span>
          </Link>

          <nav className="flex items-center gap-3 sm:gap-5" aria-label="Primary">
            <NavLink to="/" end className={navLinkCls}>
              Scan
            </NavLink>
            <NavLink to="/method" className={navLinkCls}>
              Method
            </NavLink>
            {user ? (
              <>
                <NavLink to="/projects" className={navLinkCls}>
                  My projects
                </NavLink>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex min-h-[36px] items-center rounded-sm px-1 text-sm font-medium text-dc-ink-secondary hover:text-dc-ink"
                >
                  Sign out
                </button>
              </>
            ) : (
              <NavLink to="/login" className={navLinkCls}>
                Sign in
              </NavLink>
            )}
          </nav>
        </div>
      </header>

      <main id="main-content" className="relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      <footer className="relative z-10 border-t border-dc-border bg-white/95 py-5 text-xs text-dc-ink-muted">
        <div className="mx-auto flex max-w-7xl flex-col gap-1.5 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>DepCast · Metadata-only npm maintenance risk signals. Not a guarantee of safety or abandonment.</span>
          <span>Anyone with a scan link can view it. Results expire after 30 days.</span>
        </div>
      </footer>
    </div>
  );
}
