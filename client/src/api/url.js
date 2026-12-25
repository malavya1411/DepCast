// Pure URL resolver so both local Vite proxy (empty base) and production
// VITE_API_BASE_URL work consistently and can be unit-tested in Node.
export function resolveApiUrl(path, baseUrl = '') {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return cleanBase ? `${cleanBase}${cleanPath}` : cleanPath;
}
