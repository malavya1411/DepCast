// Parses package.json and keeps ONLY dependency names and version ranges.
// Discards all other fields (scripts, repository, author, env, etc.).
import { CONFIG } from '../config.js';

const NON_REGISTRY_PREFIXES = [
  'file:',
  'link:',
  'workspace:',
  'portal:',
  'git:',
  'git+',
  'github:',
  'gitlab:',
  'bitbucket:',
  'http:',
  'https:',
  'npm:',
];

// Matches valid unscoped or scoped npm package names (conservative guard against bad input).
const VALID_PKG_NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

export function isNonRegistrySpec(versionSpec) {
  if (typeof versionSpec !== 'string') return true;
  const trimmed = versionSpec.trim().toLowerCase();
  if (!trimmed) return false;
  if (NON_REGISTRY_PREFIXES.some(p => trimmed.startsWith(p))) return true;
  // GitHub shorthand like "user/repo" or "user/repo#branch"
  if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+(#.*)?$/i.test(trimmed)) return true;
  return false;
}

export function parsePackageJson(rawInput, { maxDeps = CONFIG.maxDepsPerScan } = {}) {
  let obj = rawInput;
  if (typeof rawInput === 'string') {
    try {
      obj = JSON.parse(rawInput);
    } catch {
      const err = new Error('Invalid JSON in package.json upload.');
      err.status = 400;
      throw err;
    }
  }

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    const err = new Error('package.json must be a JSON object.');
    err.status = 400;
    throw err;
  }

  // Read ONLY dependency names and version strings. Discard every other key.
  const depMap = new Map();
  const addSection = (section, type) => {
    if (!section || typeof section !== 'object' || Array.isArray(section)) return;
    for (const [name, version] of Object.entries(section)) {
      const cleanName = String(name).trim();
      if (!cleanName || !VALID_PKG_NAME_RE.test(cleanName)) continue;
      if (depMap.has(cleanName)) continue; // runtime wins over development
      depMap.set(cleanName, {
        name: cleanName,
        version: typeof version === 'string' ? version.trim() : '',
        type,
      });
    }
  };

  addSection(obj.dependencies, 'runtime');
  addSection(obj.devDependencies, 'development');

  const all = [...depMap.values()];
  if (all.length > maxDeps) {
    const err = new Error(`Too many direct dependencies (${all.length}). Maximum per scan is ${maxDeps}.`);
    err.status = 400;
    throw err;
  }

  const toFetch = [];
  const skipped = [];

  for (const dep of all) {
    if (isNonRegistrySpec(dep.version)) {
      skipped.push({ ...dep, reason: 'non_registry_spec' });
    } else {
      toFetch.push(dep);
    }
  }

  return { toFetch, skipped, totalDeclared: all.length };
}
