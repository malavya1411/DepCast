// Fetches public GitHub repository metadata and package.json files strictly
// on the server so GITHUB_TOKEN is never exposed to the browser.
import { CONFIG } from '../config.js';

const SAFE_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const SAFE_PATH_SEGMENT_RE = /^[A-Za-z0-9_.\-@]+$/;

function isSafeSegment(seg) {
  return Boolean(seg && seg !== '.' && seg !== '..' && SAFE_SEGMENT_RE.test(seg));
}

function sanitizePackagePath(rawPath) {
  const cleaned = String(rawPath || 'package.json').trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned) return 'package.json';
  const parts = cleaned.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || !SAFE_PATH_SEGMENT_RE.test(part)) {
      return null;
    }
  }
  if (parts.at(-1) !== 'package.json') {
    parts.push('package.json');
  }
  return parts.join('/');
}

/**
 * Parses a GitHub URL (e.g. https://github.com/owner/repo) or shorthand
 * (owner/repo) into validated { owner, repo, path }. Returns null if invalid.
 */
export function parseGitHubRepoInput(input, explicitPath) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 300) return null;

  let owner = '';
  let repo = '';
  let inferredPath = '';

  if (raw.includes('://') || raw.toLowerCase().startsWith('github.com/')) {
    let url;
    try {
      url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    } catch {
      return null;
    }
    if (url.hostname.toLowerCase() !== 'github.com' && url.hostname.toLowerCase() !== 'www.github.com') {
      return null;
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');

    // Support URLs like /owner/repo/blob/main/package.json or /owner/repo/tree/main/packages/web
    if (parts.length >= 5 && (parts[2] === 'blob' || parts[2] === 'tree')) {
      inferredPath = parts.slice(4).join('/');
    }
  } else {
    const cleaned = raw.replace(/^\/+/, '').replace(/\/+$/, '');
    const parts = cleaned.split('/');
    if (parts.length !== 2) return null;
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  }

  if (!isSafeSegment(owner) || !isSafeSegment(repo)) return null;

  const pkgPath = sanitizePackagePath(explicitPath || inferredPath || 'package.json');
  if (!pkgPath) return null;

  return { owner, repo, path: pkgPath };
}

function githubHeaders(token, accept = 'application/vnd.github+json') {
  return {
    Accept: accept,
    'User-Agent': 'DepCast-API',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function searchGitHubRepos(query, {
  fetchImpl = fetch,
  token = process.env.GITHUB_TOKEN?.trim() || '',
  perPage = 6,
  timeoutMs = 10000,
} = {}) {
  const q = String(query || '').trim();
  if (q.length < 2 || q.length > 100) {
    return { ok: false, status: 400, error: 'Search query must be between 2 and 100 characters.' };
  }

  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=${perPage}&sort=stars`;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: githubHeaders(token),
      ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch {
    return { ok: false, status: 502, error: 'Could not reach GitHub. Please try again.' };
  }

  const remaining = res.headers?.get?.('x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && remaining === '0')) {
    return { ok: false, status: 429, error: 'GitHub API rate limit reached. Please try again later or paste package.json directly.' };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `GitHub search failed (HTTP ${res.status}).` };
  }

  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, status: 502, error: 'Invalid response from GitHub search.' };
  }

  const repos = (Array.isArray(data?.items) ? data.items : []).map(item => ({
    fullName: item.full_name,
    description: item.description || '',
    stars: Number.isFinite(item.stargazers_count) ? item.stargazers_count : 0,
    url: item.html_url,
    defaultBranch: item.default_branch || 'main',
    updatedAt: item.pushed_at ? item.pushed_at.slice(0, 10) : null,
  }));

  return { ok: true, repos };
}

export async function fetchGitHubPackageJson(repoInput, {
  path: explicitPath,
  fetchImpl = fetch,
  token = process.env.GITHUB_TOKEN?.trim() || '',
  maxBytes = CONFIG.maxUploadBytes,
  timeoutMs = 10000,
} = {}) {
  const parsed = parseGitHubRepoInput(repoInput, explicitPath);
  if (!parsed) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid GitHub repository URL (e.g. https://github.com/owner/repo) or owner/repo.',
    };
  }

  const encodedPath = parsed.path.split('/').map(encodeURIComponent).join('/');
  const url = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents/${encodedPath}`;

  let res;
  try {
    res = await fetchImpl(url, {
      headers: githubHeaders(token, 'application/vnd.github.raw'),
      ...(typeof AbortSignal?.timeout === 'function' ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch {
    return { ok: false, status: 502, error: 'Could not reach GitHub. Please try again.' };
  }

  const remaining = res.headers?.get?.('x-ratelimit-remaining');
  if (res.status === 429 || (res.status === 403 && remaining === '0')) {
    return { ok: false, status: 429, error: 'GitHub API rate limit reached. Please try again later or paste package.json directly.' };
  }
  if (res.status === 404) {
    return {
      ok: false,
      status: 404,
      error: `Could not find ${parsed.path} in public repository ${parsed.owner}/${parsed.repo}.`,
    };
  }
  if (res.status === 403) {
    return {
      ok: false,
      status: 403,
      error: `Access denied for ${parsed.owner}/${parsed.repo}. Only public repositories are supported.`,
    };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `GitHub returned HTTP ${res.status}.` };
  }

  const rawText = await res.text();
  if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
    return { ok: false, status: 413, error: `package.json exceeds the ${maxBytes / 1024} KB limit.` };
  }

  let pkg;
  try {
    pkg = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 422, error: `The fetched ${parsed.path} is not valid JSON.` };
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    return { ok: false, status: 422, error: `The fetched ${parsed.path} must be a JSON object.` };
  }

  return {
    ok: true,
    owner: parsed.owner,
    repo: parsed.repo,
    fullName: `${parsed.owner}/${parsed.repo}`,
    path: parsed.path,
    repoUrl: `https://github.com/${parsed.owner}/${parsed.repo}`,
    rawText,
  };
}
