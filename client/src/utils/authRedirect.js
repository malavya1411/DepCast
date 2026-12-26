// Strict relative-path sanitizer for post-login redirects (prevents open redirects).
export function sanitizeNextPath(rawPath, fallback = '/projects') {
  if (typeof rawPath !== 'string') return fallback;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//')) return fallback;
  if (trimmed.includes('\\')) return fallback;
  if (/^\/[a-z]+:/i.test(trimmed)) return fallback;
  return trimmed;
}
