// Frontend API client: talks ONLY to the DepCast Express API.
// No Supabase keys or direct database calls in client code.
import { resolveApiUrl } from './url.js';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

async function request(path, options = {}) {
  const res = await fetch(resolveApiUrl(path, API_BASE), options);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = new Error(body?.error || `Request failed (HTTP ${res.status})`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export function createScan(packageJsonObj) {
  return request('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(packageJsonObj),
  });
}

export function fetchScan(scanId) {
  return request(`/api/scan/${encodeURIComponent(scanId)}`);
}

export function fetchPackageDetail(name) {
  return request(`/api/package/${encodeURIComponent(name)}`);
}
