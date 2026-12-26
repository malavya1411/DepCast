// Database store adapter: uses real Supabase (service-role key, server-side only)
// when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set; otherwise falls back to
// an explicit in-memory store for local dev and tests.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function summarizeProjectDeps(deps = []) {
  const counts = { high: 0, medium: 0, low: 0, already_quiet: 0, not_scored: 0 };
  for (const d of deps) {
    if (d.last_status === 'high') counts.high++;
    else if (d.last_status === 'medium') counts.medium++;
    else if (d.last_status === 'low') counts.low++;
    else if (d.last_status === 'already_quiet') counts.already_quiet++;
    else counts.not_scored++;
  }
  return counts;
}

export function createMemoryStore({ failNextDepsInsert = false } = {}) {
  const packages = new Map();
  const scans = new Map();
  const snapshots = [];
  const projects = new Map();
  const projectDeps = new Map(); // projectId -> array of dep rows
  let shouldFailDeps = failNextDepsInsert;

  return {
    type: 'memory',

    async verifyAccessToken() {
      return null;
    },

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

    async listProjectsByUser(userId) {
      const out = [];
      for (const p of projects.values()) {
        if (p.user_id !== userId) continue;
        const deps = projectDeps.get(p.id) || [];
        out.push({
          id: p.id,
          name: p.name,
          lastScanAt: p.last_scan_at,
          createdAt: p.created_at,
          dependencyCount: deps.length,
          counts: summarizeProjectDeps(deps),
        });
      }
      return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    },

    async saveProjectWithDeps({ userId, name, sourceScanId, lastScanAt, deps, maxProjects = 20 }) {
      if (sourceScanId) {
        for (const p of projects.values()) {
          if (p.user_id === userId && p.source_scan_id === sourceScanId) {
            return { status: 'duplicate', project: structuredClone(p) };
          }
        }
      }
      let userCount = 0;
      for (const p of projects.values()) {
        if (p.user_id === userId) userCount++;
      }
      if (userCount >= maxProjects) {
        return { status: 'limit_reached' };
      }

      if (shouldFailDeps) {
        shouldFailDeps = false;
        // Simulate DB failure during dependency insert: nothing saved (all or nothing).
        throw new Error('Simulated dependency insert failure');
      }

      const id = crypto.randomUUID();
      const project = {
        id,
        user_id: userId,
        name,
        source_scan_id: sourceScanId ?? null,
        last_scan_at: lastScanAt,
        created_at: new Date().toISOString(),
      };
      projects.set(id, project);
      projectDeps.set(id, structuredClone(deps));
      return { status: 'created', project: structuredClone(project) };
    },

    async getProjectByIdForUser(projectId, userId) {
      const p = projects.get(projectId);
      if (!p || p.user_id !== userId) return null;
      const deps = structuredClone(projectDeps.get(projectId) || []);
      return {
        id: p.id,
        name: p.name,
        lastScanAt: p.last_scan_at,
        createdAt: p.created_at,
        dependencyCount: deps.length,
        counts: summarizeProjectDeps(deps),
        dependencies: deps.map(d => ({
          name: d.package,
          version: d.version,
          type: d.type,
          status: d.last_status,
          riskLabel: d.last_risk_label,
          lastRelease: d.last_release,
          deprecated: Boolean(d.last_deprecated),
          warningSignals: d.last_warning_signals || [],
          scopedLessTested: Boolean(d.last_scoped_less_tested),
          scoredAt: d.last_scored_at,
          modelVersion: d.last_model_version,
        })),
      };
    },

    async deleteProjectForUser(projectId, userId) {
      const p = projects.get(projectId);
      if (!p || p.user_id !== userId) return false;
      projects.delete(projectId);
      projectDeps.delete(projectId);
      return true;
    },

    _hasScanRaw(id) {
      return scans.has(id);
    },

    _setFailNextDepsInsert(flag) {
      shouldFailDeps = Boolean(flag);
    },

    _countProjectsRaw() {
      return projects.size;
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

    async verifyAccessToken(token) {
      const { data, error } = await client.auth.getUser(token);
      if (error || !data?.user?.id) return null;
      return { id: data.user.id };
    },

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

    async listProjectsByUser(userId) {
      const { data: rows, error } = await client
        .from('projects')
        .select('id, name, last_scan_at, created_at, project_dependencies ( last_status )')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(`Supabase listProjectsByUser failed: ${error.message}`);
      return (rows || []).map(p => {
        const deps = p.project_dependencies || [];
        return {
          id: p.id,
          name: p.name,
          lastScanAt: p.last_scan_at,
          createdAt: p.created_at,
          dependencyCount: deps.length,
          counts: summarizeProjectDeps(deps),
        };
      });
    },

    async saveProjectWithDeps({ userId, name, sourceScanId, lastScanAt, deps, maxProjects = 20 }) {
      const { data, error } = await client.rpc('save_project_with_deps', {
        p_user_id: userId,
        p_name: name,
        p_source_scan_id: sourceScanId ?? null,
        p_last_scan_at: lastScanAt,
        p_deps: deps,
        p_max_projects: maxProjects,
      });
      if (error) throw new Error(`Supabase save_project_with_deps failed: ${error.message}`);
      return data;
    },

    async getProjectByIdForUser(projectId, userId) {
      const { data: p, error } = await client
        .from('projects')
        .select('id, name, last_scan_at, created_at, project_dependencies ( package, version, type, last_status, last_risk_label, last_release, last_deprecated, last_warning_signals, last_scoped_less_tested, last_scored_at, last_model_version )')
        .eq('id', projectId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error) {
        // Invalid UUID syntax should behave as not found, not 500.
        if (error.code === '22P02') return null;
        throw new Error(`Supabase getProjectByIdForUser failed: ${error.message}`);
      }
      if (!p) return null;
      const deps = p.project_dependencies || [];
      return {
        id: p.id,
        name: p.name,
        lastScanAt: p.last_scan_at,
        createdAt: p.created_at,
        dependencyCount: deps.length,
        counts: summarizeProjectDeps(deps),
        dependencies: deps.map(d => ({
          name: d.package,
          version: d.version,
          type: d.type,
          status: d.last_status,
          riskLabel: d.last_risk_label,
          lastRelease: d.last_release,
          deprecated: Boolean(d.last_deprecated),
          warningSignals: Array.isArray(d.last_warning_signals) ? d.last_warning_signals : [],
          scopedLessTested: Boolean(d.last_scoped_less_tested),
          scoredAt: d.last_scored_at,
          modelVersion: d.last_model_version,
        })),
      };
    },

    async deleteProjectForUser(projectId, userId) {
      const { data, error } = await client
        .from('projects')
        .delete()
        .eq('id', projectId)
        .eq('user_id', userId)
        .select('id');
      if (error) {
        if (error.code === '22P02') return false;
        throw new Error(`Supabase deleteProjectForUser failed: ${error.message}`);
      }
      return (data?.length ?? 0) > 0;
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
