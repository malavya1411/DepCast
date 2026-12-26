import React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export default function Layout({ children }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  async function handleSignOut() {
    await signOut();
    navigate('/');
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-900">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
              DC
            </span>
            <span>DepCast</span>
          </Link>
          <nav className="flex items-center gap-4 text-sm font-medium text-slate-600 sm:gap-5" aria-label="Primary">
            <NavLink
              to="/"
              end
              className={({ isActive }) => (isActive ? 'text-slate-900' : 'hover:text-slate-900')}
            >
              Scan
            </NavLink>
            <NavLink
              to="/method"
              className={({ isActive }) => (isActive ? 'text-slate-900' : 'hover:text-slate-900')}
            >
              Method
            </NavLink>
            {user ? (
              <>
                <NavLink
                  to="/projects"
                  className={({ isActive }) => (isActive ? 'text-slate-900' : 'hover:text-slate-900')}
                >
                  My projects
                </NavLink>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="text-slate-500 hover:text-slate-900"
                >
                  Sign out
                </button>
              </>
            ) : (
              <NavLink
                to="/login"
                className={({ isActive }) => (isActive ? 'text-slate-900' : 'hover:text-slate-900')}
              >
                Sign in
              </NavLink>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {children}
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 text-xs text-slate-500">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>DepCast · Metadata-only npm maintenance risk signals. Not a guarantee of safety or abandonment.</span>
          <span>Anyone with a scan link can view it. Results expire after 30 days.</span>
        </div>
      </footer>
    </div>
  );
}
