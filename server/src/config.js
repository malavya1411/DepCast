// Centralized server configuration and documented operational limits.
export const CONFIG = {
  maxUploadBytes: 200 * 1024, // 200 KB max package.json payload
  maxDepsPerScan: 200,        // Cap direct dependencies scored per scan
  registryConcurrency: 4,     // Max concurrent live npm registry requests
  packageCacheTtlMs: 24 * 60 * 60 * 1000,      // 24 hours
  scanTtlMs: 30 * 24 * 60 * 60 * 1000,         // 30 days
  rateLimitWindowMs: 15 * 60 * 1000,           // 15 minutes
  rateLimitMaxScans: 20,                       // 20 scans per IP per window
  rateLimitMaxPackage: 30,                     // 30 package detail fetches per IP per window
  rateLimitMaxScanReads: 60,                   // 60 scan reads/deletes per IP per window
  rateLimitMaxProjects: 60,                    // 60 project reads per IP per window
  rateLimitMaxProjectWrites: 15,               // 15 project creates/deletes per IP per window
  rateLimitMaxGitHub: 60,                      // 60 GitHub repo searches/lookups per IP per window
  maxProjectsPerUser: 20,                      // Cap saved projects per authenticated user
  downloadFloorChecked: false,                 // Training >=1,000 dl floor is NOT checked live
  maxWarningSignals: 3,
};
