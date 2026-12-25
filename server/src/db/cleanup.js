// Deletes ONLY expired rows from public.scans (expires_at <= now()).
// Does NOT touch packages, snapshots, projects, project_dependencies, or alerts.
// Usage: node --env-file-if-exists=.env server/src/db/cleanup.js
import { createClient } from '@supabase/supabase-js';

export async function deleteExpiredScans(client, nowIso = new Date().toISOString()) {
  const { data, error } = await client
    .from('scans')
    .delete()
    .lte('expires_at', nowIso)
    .select('id');
  if (error) {
    throw new Error(`Failed to delete expired scans: ${error.message}`);
  }
  return data?.length ?? 0;
}

async function main() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  const client = createClient(new URL(url).origin, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const deleted = await deleteExpiredScans(client);
  console.log(`Deleted ${deleted} expired scan(s).`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
