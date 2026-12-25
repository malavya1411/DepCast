// Centralized server configuration and documented operational limits.
export const CONFIG = {
  maxUploadBytes: 200 * 1024, // 200 KB max package.json payload
  maxDepsPerScan: 200,        // Cap direct dependencies scored per scan
  registryConcurrency: 4,     // Max concurrent live npm registry requests
  packageCacheTtlMs: 24 * 60 * 60 * 1000,      // 24 hours
  scanTtlMs: 30 * 24 * 60 * 60 * 1000,         // 30 days
  rateLimitWindowMs: 15 * 60 * 1000,           // 15 minutes
  rateLimitMaxScans: 20,                       // 20 scans per IP per window
  downloadFloorChecked: false,                 // Training >=1,000 dl floor is NOT checked live
  maxWarningSignals: 3,
};
