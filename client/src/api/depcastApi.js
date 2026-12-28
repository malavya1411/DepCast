// Frontend API client: talks ONLY to the DepCast Express API.
// No Supabase keys or direct database calls in client code.
import { resolveApiUrl, shouldRetryWakeUp } from './url.js';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';
const WAKEUP_RETRY_DELAYS_MS = [3000, 6000, 10000];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(path, options = {}, { onWakingUp } = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const url = resolveApiUrl(path, API_BASE);

  for (let attempt = 0; attempt <= WAKEUP_RETRY_DELAYS_MS.length; attempt++) {
    const res = await fetch(url, options);
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (shouldRetryWakeUp({ method, status: res.status, isJson }) && attempt < WAKEUP_RETRY_DELAYS_MS.length) {
      if (onWakingUp) onWakingUp(true);
      await sleep(WAKEUP_RETRY_DELAYS_MS[attempt]);
      continue;
    }

    let body = null;
    if (isJson) {
      try {
        body = await res.json();
      } catch {
        body = null;
      }
    }

    if (!res.ok) {
      const err = new Error(body?.error || `Request failed (HTTP ${res.status})`);
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return body;
  }
}

export function createScan(packageJsonObj, opts) {
  return request('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(packageJsonObj),
  }, opts);
}

export function fetchScan(scanId, opts) {
  return request(`/api/scan/${encodeURIComponent(scanId)}`, {}, opts);
}

export function fetchPackageDetail(name, opts) {
  return request(`/api/package/${encodeURIComponent(name)}`, {}, opts);
}

function authHeaders(accessToken) {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

export function listProjects(accessToken, opts) {
  return request('/api/projects', { headers: authHeaders(accessToken) }, opts);
}

export function saveProject({ name, scanId, accessToken }, opts) {
  return request('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(accessToken) },
    body: JSON.stringify({ name, scanId }),
  }, opts);
}

export function fetchProject(projectId, accessToken, opts) {
  return request(`/api/projects/${encodeURIComponent(projectId)}`, {
    headers: authHeaders(accessToken),
  }, opts);
}

export function deleteProject(projectId, accessToken, opts) {
  return request(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
    headers: authHeaders(accessToken),
  }, opts);
}

export function searchGitHubRepos(query, opts) {
  return request(`/api/github/search?q=${encodeURIComponent(query)}`, {}, opts);
}

export function fetchGitHubPackageJson(repo, path, opts) {
  return request('/api/github/package-json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo, ...(path ? { path } : {}) }),
  }, opts);
}
