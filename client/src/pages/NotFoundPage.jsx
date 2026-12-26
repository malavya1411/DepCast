import React from 'react';
import { Link } from 'react-router-dom';
import StatePanel from '../components/StatePanel.jsx';

export default function NotFoundPage() {
  return (
    <StatePanel
      eyebrow="HTTP 404"
      title="Page not found"
      message="That page does not exist. Head back to scan a package.json or read how DepCast works."
      actions={
        <>
          <Link
            to="/"
            className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-action bg-dc-action px-4 py-2 text-sm font-medium text-white hover:bg-dc-action-hover"
          >
            Back home
          </Link>
          <Link
            to="/method"
            className="inline-flex min-h-[40px] items-center justify-center rounded-md border border-dc-border-strong bg-white px-4 py-2 text-sm font-medium text-dc-ink hover:border-dc-action hover:bg-dc-subtle"
          >
            Method &amp; accuracy
          </Link>
        </>
      }
    />
  );
}
