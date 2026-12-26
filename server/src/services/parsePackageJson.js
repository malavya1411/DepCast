// Parses package.json and keeps ONLY dependency names and allowlisted version ranges.
// Discards all other fields (scripts, repository, author, env, etc.).
import semver from 'semver';
import { CONFIG } from '../config.js';

export const NON_REGISTRY_VERSION_LABEL = 'non-registry';

// Matches valid unscoped or scoped npm package names (conservative guard against bad input).
const VALID_PKG_NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

// Simple npm dist-tags only (e.g. "latest", "next", "beta-1"). Excludes "/", ":", "@", spaces.
const SIMPLE_DIST_TAG_RE = /^[a-z][a-z0-9._-]{0,31}$/i;

export function isAllowedRegistryVersion(versionSpec) {
  if (typeof versionSpec !== 'string') return false;
  const trimmed = versionSpec.trim();
  if (!trimmed) return false;
  if (semver.validRange(trimmed, { loose: false }) !== null) return true;
  if (SIMPLE_DIST_TAG_RE.test(trimmed)) return true;
  return false;
}

export function sanitizeDeclaredVersion(versionSpec) {
  if (typeof versionSpec !== 'string') return NON_REGISTRY_VERSION_LABEL;
  const trimmed = versionSpec.trim();
  if (!trimmed) return '';
  return isAllowedRegistryVersion(trimmed) ? trimmed : NON_REGISTRY_VERSION_LABEL;
}

export function isNonRegistrySpec(versionSpec) {
  if (typeof versionSpec !== 'string') return true;
  const trimmed = versionSpec.trim();
  if (!trimmed) return false;
  return !isAllowedRegistryVersion(trimmed);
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

  // Read ONLY dependency names and allowlisted version strings. Discard every other key.
  const depMap = new Map();
  const addSection = (section, type) => {
    if (!section || typeof section !== 'object' || Array.isArray(section)) return;
    for (const [name, version] of Object.entries(section)) {
      const cleanName = String(name).trim();
      if (!cleanName || !VALID_PKG_NAME_RE.test(cleanName)) continue;
      if (depMap.has(cleanName)) continue; // runtime wins over development
      const rawSpec = typeof version === 'string' ? version.trim() : '';
      const nonRegistry = isNonRegistrySpec(rawSpec);
      depMap.set(cleanName, {
        name: cleanName,
        version: nonRegistry ? NON_REGISTRY_VERSION_LABEL : sanitizeDeclaredVersion(rawSpec),
        type,
        nonRegistry,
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
    if (dep.nonRegistry) {
      skipped.push({
        name: dep.name,
        version: NON_REGISTRY_VERSION_LABEL,
        type: dep.type,
        reason: 'non_registry_spec',
      });
    } else {
      toFetch.push({
        name: dep.name,
        version: dep.version,
        type: dep.type,
      });
    }
  }

  return { toFetch, skipped, totalDeclared: all.length };
}
