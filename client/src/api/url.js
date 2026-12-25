// Pure URL resolver so both local Vite proxy (empty base) and production
// VITE_API_BASE_URL work consistently and can be unit-tested in Node.
export function resolveApiUrl(path, baseUrl = '') {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}

// Decides whether a 502/503 response should be retried as a host wake-up.
// - GET/HEAD requests are idempotent: safe to retry on 502/503.
// - POST requests (scan creation): retry only when the response is NOT JSON
//   (e.g. a proxy's HTML cold-start page). This reduces—but cannot completely
//   eliminate—the chance of duplicate scans if a gateway fails after forwarding.
export function shouldRetryWakeUp({ method = 'GET', status, isJson = false }) {
  if (status !== 502 && status !== 503) return false;
  const upper = String(method).toUpperCase();
  if (upper === 'GET' || upper === 'HEAD') return true;
  if (upper === 'POST') return !isJson;
  return false;
}
