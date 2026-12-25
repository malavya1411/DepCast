// Database store adapter: uses real Supabase (service-role key, server-side only)
// when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set; otherwise falls back to
// an explicit in-memory store for local dev and tests.
import { createClient } from '@supabase/supabase-js';

export function createMemoryStore() {
  const packages = new Map();
  const scans = new Map();
  const snapshots = [];

  return {
    type: 'memory',

    async getCachedPackage(name, ttlMs, nowMs = Date.now()) {
      const entry = packages.get(name);
      if (!entry) return null;
      const age = nowMs - Date.parse(entry.fetched_at);
      if (!Number.isFinite(age) || age > ttlMs) {
        packages.delete(name);
        return null;
      }
      return entry;
    },

    async saveCachedPackage(name, metadata, fetchedAt = new Date().toISOString()) {
      packages.set(name, { name, metadata, fetched_at: fetchedAt });
    },

    async createScan(scan) {
      scans.set(scan.id, structuredClone(scan));
      return structuredClone(scan);
    },

    async updateScan(id, patch) {
      const existing = scans.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      scans.set(id, structuredClone(updated));
      return structuredClone(updated);
    },

    async getScan(id, nowMs = Date.now()) {
      const scan = scans.get(id);
      if (!scan) return { state: 'not_found', scan: null };
      if (Date.parse(scan.expires_at) <= nowMs) {
        scans.delete(id);
        return { state: 'expired', scan: null };
      }
      return { state: 'ok', scan: structuredClone(scan) };
    },

    async saveSnapshot(snap) {
      snapshots.push(structuredClone(snap));
    },

    _hasScanRaw(id) {
      return scans.has(id);
    },
  };
}

export function createSupabaseStore({ url, serviceRoleKey }) {
  // Accept origin-only URLs or ones copied with a trailing /rest/v1/ path.
  const origin = new URL(url).origin;
  const client = createClient(origin, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return {
    type: 'supabase',

    async getCachedPackage(name, ttlMs, nowMs = Date.now()) {
      const { data, error } = await client
        .from('packages')
        .select('name, metadata, fetched_at')
        .eq('name', name)
        .maybeSingle();
      if (error || !data) return null;
      const age = nowMs - Date.parse(data.fetched_at);
      if (!Number.isFinite(age) || age > ttlMs) return null;
      return data;
    },

    async saveCachedPackage(name, metadata, fetchedAt = new Date().toISOString()) {
      const { error } = await client
        .from('packages')
        .upsert({ name, metadata, fetched_at: fetchedAt }, { onConflict: 'name' });
      if (error) throw new Error(`Supabase saveCachedPackage failed: ${error.message}`);
    },

    async createScan(scan) {
      const { error } = await client.from('scans').insert(scan);
      if (error) throw new Error(`Supabase createScan failed: ${error.message}`);
      return scan;
    },

    async updateScan(id, patch) {
      const { data, error } = await client
        .from('scans')
        .update(patch)
        .eq('id', id)
        .select()
        .single();
      if (error) throw new Error(`Supabase updateScan failed: ${error.message}`);
      return data;
    },

    async getScan(id, nowMs = Date.now()) {
      const { data, error } = await client
        .from('scans')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new Error(`Supabase getScan failed: ${error.message}`);
      if (!data) return { state: 'not_found', scan: null };
      if (Date.parse(data.expires_at) <= nowMs) {
        await client.from('scans').delete().eq('id', id);
        return { state: 'expired', scan: null };
      }
      return { state: 'ok', scan: data };
    },

    async saveSnapshot(snap) {
      const { error } = await client.from('snapshots').insert(snap);
      if (error) throw new Error(`Supabase saveSnapshot failed: ${error.message}`);
    },
  };
}

export function createStoreFromEnv(env = process.env) {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return createSupabaseStore({
      url: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    });
  }
  return createMemoryStore();
}
