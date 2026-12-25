import React from 'react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-4 shadow-sm">
      <p className="text-sm font-semibold text-slate-400">404</p>
      <h1 className="text-2xl font-bold text-slate-900">Page not found</h1>
      <p className="text-sm text-slate-600">
        That page does not exist. Head back to scan a <code className="font-mono">package.json</code>.
      </p>
      <Link
        to="/"
        className="inline-block rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
      >
        Back home
      </Link>
    </div>
  );
}
