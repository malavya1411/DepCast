# DepCast

**DepCast** reads a project's `package.json` and ranks its **direct** npm dependencies by the risk of publishing **no stable release in the next 24 months**.

It is designed to be transparent, conservative, and honest about uncertainty:
- **Metadata only:** never installs or executes code from scanned packages, and discards every field from uploads except dependency names and version ranges.
- **No fabricated explanations:** user-facing **warning signals** are fixed, empirically checked rules on release history—not claims about *why* the ML model made its internal decision.
- **No raw percentages:** users see risk bands (**High risk**, **Medium risk**, **Lower risk**—never "safe"), factual statuses (**Already quiet**, **Too new**, **No stable release yet**, **Unavailable**, **Skipped**), and plain-language warning signals.
- **Honest gate & trade-offs:** the ML model only shipped because it beat a strong simple baseline (`days since last release`) on a single held-out `2024` test set with statistically significant bootstrap confidence intervals.

---

## Table of Contents

1. [How It Works](#how-it-works)
2. [Repository Structure](#repository-structure)
3. [Tech Stack](#tech-stack)
4. [Status Definitions & Risk Bands](#status-definitions--risk-bands)
5. [Warning Signals (Validated on 2020–2022)](#warning-signals-validated-on-20202022)
6. [Dataset & Anti-Leakage Methodology](#dataset--anti-leakage-methodology)
7. [Model Evaluation & Release Gate](#model-evaluation--release-gate)
8. [ONNX Export & Cross-Runtime Parity](#onnx-export--cross-runtime-parity)
9. [API Reference & Operational Limits](#api-reference--operational-limits)
10. [Database Schema & Security Model](#database-schema--security-model)
11. [Local Setup](#local-setup)
12. [Tests & Build](#tests--build)
13. [Deployment (Render + Vercel + Supabase)](#deployment-render--vercel--supabase)
14. [Known Limitations](#known-limitations)
15. [Roadmap](#roadmap)

---

## How It Works

```mermaid
flowchart LR
    A["package.json upload / paste"] --> B["Express API: POST /api/scan"]
    B --> C["parsePackageJson.js\n(names + versions only,\ncap 200 deps, skip local/git)"]
    C --> D["24h Supabase cache\n(public.packages)"]
    D -->|cache miss| E["npm registry\nFULL packument fetch"]
    D -->|cache hit| F["shared/features.js\n(8 features, t < scan date)"]
    E --> F
    F --> G{"Eligible?\n(age ≥ 1y & active in 24m)"}
    G -->|no| H["Already quiet / Too new /\nNo stable release yet"]
    G -->|yes| I["score(features)\nonnxruntime-node (lgbm-no-dl-v1)"]
    I --> J["Risk band (2022 thresholds)\n+ rule-based warning signals"]
    H --> K["Saved scan in Supabase\n(expires in 30 days)"]
    J --> K
    K --> L["React UI\n/scan/:id & /package/:name"]
```

A key architectural invariant is **one shared feature module** ([`shared/features.js`](shared/features.js)) imported by **both** training dataset generation ([`ml/dataset.mjs`](ml/dataset.mjs)) and the live Express API ([`server/src/services/scanner.js`](server/src/services/scanner.js)), eliminating training/serving skew.

---

## Repository Structure

```text
DepCast/
├── shared/
│   ├── features.js            # Single source of truth for feature extraction & no-leakage guard
│   └── features.test.mjs      # Cutoff, prerelease, time.modified, and leakage tests
├── ml/
│   ├── sample.mjs             # Seeded Fisher-Yates sampling from all-the-package-names
│   ├── collect.mjs            # Resumable packument collector with backoff & scoped encoding
│   ├── dataset.mjs            # Builds dataset.csv + m1-report.json via shared/features.js
│   ├── run-m1.mjs             # Full M1 runner (concurrency=1 on downloads API, fully resumable)
│   ├── pilot.mjs              # Pilot screening script (10k random names across 4 cutoffs)
│   ├── investigate-downloads.mjs # Daily zero-download gap & null-stub diagnostic script
│   ├── build-scoped-eval.mjs  # Builds evaluation-only scoped 2024 test set (n=60)
│   ├── train.py               # Two-phase LightGBM trainer (--phase tune / --phase eval)
│   ├── export.py              # Exports locked LightGBM model to ONNX via onnxmltools
│   ├── requirements.txt       # Pinned Python ML dependencies (training/export only)
│   ├── m1-config.json         # Pinned seed, name-list version, cutoffs, and limitations
│   ├── m1-report.json         # Dataset summary, exclusions, publisher concentration, audit rows
│   ├── m2-lock.json           # Locked 2022 model choice, hyperparams, and thresholds (59fb25d)
│   ├── m2-report.json         # Single held-out 2024 evaluation + bootstrap CIs + gate result
│   ├── m2-decision.md         # Decision note explaining why model_no_downloads was shipped
│   ├── model_no_downloads.txt # Shipped LightGBM booster (8 features)
│   ├── model_no_downloads.onnx# Exported ONNX model served in Node (143,401 bytes)
│   ├── model_with_downloads.txt # Secondary LightGBM booster (9 features, locked 2022 winner)
│   └── test_train.py          # Feature guard, disjoint split, tie-safe P@10%, bootstrap tests
├── server/
│   ├── src/
│   │   ├── index.js           # Server entrypoint (loads .env when present)
│   │   ├── app.js             # Express routes, configurable TRUST_PROXY, CORS, rate limiters
│   │   ├── config.js          # Centralized operational limits & TTLs
│   │   ├── model/
│   │   │   ├── scorer.js      # Swappable score(features) (ONNX default; NO silent fallback)
│   │   │   └── warningSignals.js # 3 validated rule-based warning signals
│   │   ├── services/
│   │   │   ├── parsePackageJson.js # Strict upload parser (names + versions only)
│   │   │   ├── registry.js    # Full packument client, retry/backoff, 24h cache, stub detection
│   │   │   └── scanner.js     # Dependency orchestrator, status mapping, quarterly history
│   │   └── db/
│   │       ├── schema.sql     # Supabase PostgreSQL schema, RLS on all tables, service_role grants
│   │       ├── store.js       # Supabase adapter + in-memory fallback for tests/offline dev
│   │       └── cleanup.js     # Deletes ONLY expired rows from public.scans
│   └── test/
│       ├── api.test.js        # End-to-end API, caps, cache, expiry, CORS, proxy rate-limit tests
│       ├── features-parity.test.js # JS features vs dataset.csv (fresh-clone safe + full local)
│       ├── onnx-parity.test.js     # Python LightGBM vs onnxruntime-node (2024 + NaN rows)
│       ├── scorer.test.js     # Verifies no silent fallback to rule scorer
│       └── fixtures/          # Small committed fixtures so npm test works on a fresh clone
├── client/
│   ├── vercel.json            # SPA rewrite so refreshing React routes never 404s
│   ├── vite.config.js         # Local dev proxy (/api -> http://localhost:3001)
│   ├── src/
│   │   ├── api/               # url.js (pure resolver) + depcastApi.js (Express API only)
│   │   ├── components/        # Layout.jsx, StatusBadge.jsx
│   │   ├── data/method-report.json # Committed metrics loaded by MethodPage
│   │   ├── hooks/useSlowLoading.js # Cold-start "server is waking up" indicator (>4s)
│   │   ├── pages/             # HomePage, ResultsPage, PackageDetailPage, MethodPage, NotFoundPage
│   │   └── utils/             # exportCsv.js (formula-safe), results.js (sort/filter/backoff)
│   └── test/utils.test.js     # CSV injection, sorting, filtering, URL resolver, polling backoff
├── .env.example               # Server environment variable template (no real secrets)
├── DepCast PRD.md             # Product Requirements Document
└── package.json               # Root ESM project ("type": "module"), Node scripts & tests
```

---

## Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| **Frontend** | React 18, Vite 6, Tailwind CSS 3 (JavaScript only) | No TypeScript; system font stacks; Supabase URL + anon key for GitHub OAuth sign-in only (no service key) |
| **Routing & Data** | React Router 7 (`7.18.8`), TanStack Query 5 | Progressive polling backoff on running scans |
| **Charts** | Recharts 2 | 12-quarter stable releases bar chart (**no downloads chart**) |
| **Backend** | Node.js `v24.x` (`v24.14.1` tested), Express | `express-rate-limit` with configurable `TRUST_PROXY` |
| **ML Serving** | `onnxruntime-node` | Serves `ml/model_no_downloads.onnx` (143 KB); **no Python in production** |
| **Database** | Supabase (PostgreSQL) | RLS enabled on all 6 tables; `service_role` key server-side only |
| **ML Training** | Python `3.13`, pandas, scikit-learn, LightGBM, `onnxmltools` | Pinned in [`ml/requirements.txt`](ml/requirements.txt) |

---

## Status Definitions & Risk Bands

DepCast only scores packages that match the **exact same eligibility rules** used during training:

| Status | Display Label | When Applied |
|---|---|---|
| `high` | **High risk** | Eligible package, score ≥ `0.825608` (top 10% on `2022` validation) |
| `medium` | **Medium risk** | Eligible package, score ≥ `0.688842` and `< 0.825608` (next 20% on `2022`) |
| `low` | **Lower risk** | Eligible package, score `< 0.688842` (explicitly *"lower risk"*, never *"safe"*) |
| `already_quiet` | **Already quiet** | No stable release in the previous 24 months (a fact, not a prediction) |
| `too_new` | **Too new** | First stable release was less than 1 year ago |
| `no_release_before_cutoff` | **No stable release yet** | Zero stable semver releases published before the scan date (e.g. prerelease-only) |
| `unavailable` | **Unavailable** | Registry HTTP `404`, `time.unpublished` stub, or fetch failure after retries |
| `skipped` | **Skipped** | Non-registry spec (`file:`, `link:`, `workspace:`, `git:`, `git+`, `github:`, `http(s):`, `npm:`, `user/repo`) |

Additional display tags (never fed into the ML model):
- **Deprecated:** shown next to any status when `versions[dist-tags.latest].deprecated` is set.
- **Less tested:** shown on scoped packages (`@scope/pkg`), because training used unscoped packages only.

Default sort order on `/scan/:id`: **High risk → Medium risk → Already quiet → Lower risk → Not scored**, with `runtime` dependencies before `development` dependencies, then alphabetical.

---

## Warning Signals (Validated on 2020–2022)

Each candidate rule was checked empirically on all **7,390 eligible `2020–2022` rows** (base went-quiet rate **`47.16%`**). Rules with weak, redundant, or negative lift—or poor standalone separation—were **dropped**:

| Rule | Fires on `2020–2022` | Went-quiet rate (yes) | Went-quiet rate (no) | Lift | Status |
|---|---:|---:|---:|---:|---|
| `days_since_release >= 365` | 32.8% (2,421) | **78.27%** | 32.00% | **+46.3pp** | **Kept** |
| `releases_24m <= 2` | 28.4% (2,098) | **71.78%** | 37.40% | **+34.4pp** | **Kept** |
| `total_releases <= 5` | 16.1% (1,187) | **72.54%** | 42.30% | **+30.2pp** | **Kept** |
| `days_since_release` 180–364 | 21.2% (1,564) | 53.58% | — | +6.4pp vs base | Dropped |
| `releases_12m == 0` | 32.7% (2,417) | 78.36% | 31.99% | +46.4pp | Dropped (redundant with `>= 365d`) |
| Slowing release pace (`r12 < prior 12m`) | 63.2% (4,669) | 55.84% | 32.27% | +23.6pp | Dropped (per review) |
| `publishers_24m == 1` | 85.1% (6,289) | 50.66% | 27.16% | +23.5pp | Dropped (shown as neutral fact only) |
| `median_gap_days >= 120` | 11.7% (863) | 59.68% | 45.50% | +14.2pp | Dropped |
| `dependency_count == 0` | 29.0% (2,142) | 53.50% | 44.57% | +8.9pp | Dropped |
| `age_days >= 1460` | 34.9% (2,582) | 45.70% | 47.94% | −2.2pp | Dropped |

When none of the 3 kept rules fire, the UI displays *"No warning signals were triggered"* without implying the package is safe.

---

## Dataset & Anti-Leakage Methodology

### Sampling (Avoiding Survivorship Bias)
- Source universe: **`all-the-package-names@2.0.2665`** (`4,848,980` total package names; `2,854,447` unscoped).
- Fixed seed: **`seed=42`**, uniform partial Fisher-Yates sampling **without replacement** (`145,000` unscoped names).
- Candidates were **never** selected by current popularity, stars, deprecation flags, inactivity, or dependent count.
- **Why unscoped only:** `api.npmjs.org` rejects scoped packages in bulk lookups (HTTP `400`: `"scoped packages are not currently supported in bulk lookups"`), and single-package lookups are heavily rate-limited (`41.1%` of the 10k pilot sample was scoped). A separate evaluation-only scoped test set (`n=60`, `2024-01-01`) was collected at concurrency 1 with 0 429s.
- **Pre-cutoff popularity filter:** `≥ 1,000` downloads in the 90 days strictly before each cutoff (`[T - 90d, T - 1d]`). Download calls ran at `concurrency=1` with `450ms` delay and strict retry-or-stop handling (failed chunks were **never** recorded as `0` or `null`).

### Stable Release Definition & Label
- **Stable release:** semver matching `/^\d+\.\d+\.\d+(\+.*)?$/` (no prerelease tags such as `-alpha`, `-beta`, `-rc`).
- **Timestamp source:** `packument.time[version]` only—**never** `time.modified` or `time.created`.
- **Target label (`went_quiet`):** `1` if **zero** stable releases fall in `[T, T + 24 months)`, `0` otherwise.

### Dataset Summary (`ml/dataset.csv`, `ml/m1-report.json`)
- **Total:** **9,803 rows**, **5,267 unique eligible packages**, **4,581 went quiet (`0.4673`)**
- **Data quality:** `0` duplicate `(package, cutoff)` rows; `0` missing values in all feature and label columns (`19` missing in audit-only `publisher`).
- **Publisher concentration:** largest publisher family is `sindresorhus` (103 rows, `1.05%`), followed by `wooorm` (92 rows, `0.94%`) and `ionicabizau` (49 rows, `0.50%`).

| Cutoff | Rows | Went quiet | Positive rate | Excluded: `< 1k dl` | Too new | Already quiet | No rel `< T` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `2020-01-01` | 2,347 | 1,113 | 0.4742 | 4,705 | 524 | 1,633 | 31 |
| `2021-01-01` | 2,583 | 1,223 | 0.4735 | 3,720 | 622 | 2,277 | 38 |
| `2022-01-01` | 2,460 | 1,149 | 0.4671 | 3,605 | 400 | 2,741 | 34 |
| `2024-01-01` | 2,413 | 1,096 | 0.4542 | 2,550 | 557 | 3,677 | 43 |

### Explicit Model Features (`model_no_downloads`)
1. `age_days` — days from first stable release to cutoff
2. `days_since_release` — days from most recent stable release to cutoff
3. `releases_12m` — stable releases in the 12 months before cutoff
4. `releases_24m` — stable releases in the 24 months before cutoff
5. `total_releases` — total stable releases strictly before cutoff
6. `median_gap_days` — median gap (days) between consecutive stable releases
7. `publishers_24m` — distinct `_npmUser.name` publishers across releases in the prior 24 months
8. `dependency_count` — number of runtime `dependencies` in the latest stable release before cutoff

**Explicitly forbidden from training:** `went_quiet`, `package`, `publisher`, `cutoff`, current stars, current maintainers, OpenSSF Scorecard, and current deprecation flags. Verified by both Node (`assertNoLeakage` + mutation tests in [`shared/features.test.mjs`](shared/features.test.mjs)) and Python ([`ml/test_train.py`](ml/test_train.py)).

---

## Model Evaluation & Release Gate

- **Splits:** train `2020-01-01` + `2021-01-01` (`4,930` rows), tune / early-stop / risk thresholds on `2022-01-01` (`2,460` rows), single held-out evaluation on `2024-01-01` (`2,413` rows).
- **Locked before touching `2024`:** commit `59fb25d` ([`ml/m2-lock.json`](ml/m2-lock.json)).
- **Tie-safe metric:** `precision@top10%` computes the **order-invariant expected precision across ties** at the 10% cutoff (never dependent on row order).

### Held-Out `2024` Results (PR-AUC / Precision@10%)

| Slice | Rows | Base rate | Rule: quiet 12m | Rule: days since | `model_no_downloads` (shipped) | `model_with_downloads` (locked 2022 winner) |
|---|---:|---:|---:|---:|---:|---:|
| **All `2024` test rows** | 2,413 | 0.4542 | 0.6197 / 0.7560 | 0.7447 / 0.8133 | **0.7753 / 0.8714** | **0.7780 / 0.8714** |
| **`downloads_90d >= 13,000`** | 1,038 | 0.3709 | 0.5272 / 0.6794 | 0.6645 / 0.7087 | 0.6914 / **0.8058** | **0.6953** / 0.7961 |
| **Absent from training (`2020–2021`)** | 1,389 | 0.4766 | 0.6576 / 0.8031 | 0.7891 / 0.8623 | 0.8048 / 0.8913 | **0.8075 / 0.9058** |
| **Scoped eval (`2024`, eval-only)** | 60 | 0.3500 | 0.5553 / 0.8889 | 0.6680 / 0.8333 | **0.6743** / 0.8333 | 0.6517 / 0.8333 |

> **Scoped-package evaluation (`n=60`) is inconclusive:** 10% of 60 packages is only 6 packages, so variance is wide.

### Paired Package-Cluster Bootstrap 95% CI (`model − days_since_release`, 2,000 resamples on `2024`)

| Model | PR-AUC diff (mean) | PR-AUC 95% CI | P@10% diff (mean) | P@10% 95% CI |
|---|---:|---:|---:|---:|
| `model_with_downloads` (locked 2022 winner) | +0.0331 | `[+0.0167, +0.0500]` | +0.0592 | `[+0.0083, +0.1120]` |
| **`model_no_downloads` (shipped)** | **+0.0305** | **`[+0.0160, +0.0463]`** | **+0.0658** | **`[+0.0124, +0.1203]`** |

### PRD Release Gate & Serving Decision
- **PRD gate:** **PASSED** (`model_with_downloads` beat `days_since_release` on both PR-AUC `+0.0333` and P@10% `+0.0581`).
- **Why `model_no_downloads` is shipped:** decided **after** seeing `2024`, purely for **serving reliability** (not to chase higher metrics). It also independently passed the gate (`+0.0306` PR-AUC, `+0.0581` P@10%) and eliminates the runtime dependency on `api.npmjs.org/downloads` (which rate-limits heavily, rejects scoped bulk lookups, and had historical zero-download gaps). Original [`ml/m2-lock.json`](ml/m2-lock.json) remains unchanged; full rationale is in [`ml/m2-decision.md`](ml/m2-decision.md).

### `2024` Risk Band Distribution (`model_no_downloads`, thresholds locked on `2022`)

| Band | Threshold (`2022`) | Rows | Share of `2024` | Went quiet | Went-quiet rate |
|---|---|---:|---:|---:|---:|
| **High risk** | `>= 0.825608` | 230 | 9.53% | 203 | **88.26%** |
| **Medium risk** | `>= 0.688842` | 464 | 19.23% | 332 | **71.55%** |
| **Lower risk** | `< 0.688842` | 1,719 | 71.24% | 561 | **32.64%** |

---

## ONNX Export & Cross-Runtime Parity

`ml/export.py` converts `ml/model_no_downloads.txt` using `onnxmltools` (without retraining or modifying thresholds) to [`ml/model_no_downloads.onnx`](ml/model_no_downloads.onnx) (`143,401` bytes). Verified against Python LightGBM:

| Check | Rows | Max abs score diff | Band mismatches |
|---|---:|---:|---:|
| Full `2024` test set (`onnxruntime-node`) | 2,413 | `1.169e-7` | **0** |
| Missing-value `NaN` edge cases (all-NaN + 1 per feature) | 9 | `9.089e-8` | **0** |
| Full-packument feature parity (`shared/features.js` vs `dataset.csv`) | 100 | `0` exact mismatches | **0** |

The server scorer ([`server/src/model/scorer.js`](server/src/model/scorer.js)) uses a single `score(features)` interface (`lgbm-no-dl-v1` via ONNX by default, or `rule-days-v1` only when explicitly configured via `SCORER_MODE=rule`). **If ONNX fails to load or receives invalid input, it throws loudly—there is no silent fallback to the rule.**

---

## API Reference & Operational Limits

| Method | Path | Rate limit (15m / IP) | Purpose |
|---|---|---:|---|
| `POST` | `/api/scan` | 20 | Validate & scan `package.json` (max 200 KB, max 200 direct deps). Returns `201 { scanId, total, skippedCount, storeType, expiresAt }`. |
| `GET` | `/api/scan/:id` | 60 | Fetch scan progress & results. Returns `410` (and deletes row) if expired, `404` if not found. |
| `GET` | `/api/package/:name` | 30 | Full package detail, warning signals, `publishers24m` count, and 12-quarter release counts (URL-encode scoped names: `@babel%2Fcore`). |
| `GET` | `/api/health` | Unrestricted | Returns `{ ok, storeType, modelVersion, scorerMode, limits, trustProxy, downloadFloorChecked }`. |

**Operational safeguards:**
- Full npm packuments requested explicitly (`Accept: application/json`), never abbreviated metadata.
- Registry concurrency capped at **`4`** per scan with exponential backoff + jitter + `Retry-After` on `429`/`5xx`.
- `24-hour` cache TTL on `public.packages`; `30-day` expiry on `public.scans`.
- Uploads over `200 KB` return HTTP `413`; uploads over `200` direct dependencies return HTTP `400` (no silent truncation).
- Frontend CSV export ([`client/src/utils/exportCsv.js`](client/src/utils/exportCsv.js)) neutralizes formula injection (prefixes leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`).
- Progressive polling backoff on `/scan/:id` (`3s → 6s → 12s → 20s`) keeps even a 10-minute slow scan + refreshes under the `60 / 15m` limit.
- Exact-match comma-separated `CORS_ORIGIN` and configurable `TRUST_PROXY` (`false` locally; set hop count behind a reverse proxy).

---

## Database Schema & Security Model

[`server/src/db/schema.sql`](server/src/db/schema.sql) defines 6 tables:
- **P0 server-only tables:** `packages`, `snapshots`, `scans`
- **P1 saved-project tables:** `projects`, `project_dependencies`, `project_history`, `alerts`

Security posture:
- **Row Level Security (RLS)** is enabled on all tables.
- Explicit `REVOKE ALL ... FROM anon, authenticated`; explicit grants to `service_role` only.
- Express verifies the user's Supabase JWT on every project route and filters reads/deletes by the verified user ID (`service_role` bypasses RLS).
- **`SUPABASE_SERVICE_ROLE_KEY` stays server-side only.** The frontend uses only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (lazy-loaded `@supabase/supabase-js`) for optional GitHub sign-in; all project data goes through Express.
- Non-registry dependency versions (`git+`, `http(s):`, `file:`, `link:`, `workspace:`, etc.) are redacted to `"non-registry"` via a `semver` allowlist before storage.
- **No secrets in git history:** audited all commits and tracked files for `.env`, JWTs (`eyJ...`), `sb_secret_`, and database connection strings.

---

## Local Setup

### Prerequisites
- **Node.js:** `v24.x` (tested on `v24.14.1`)
- **Python (only to re-run training/export):** Python `3.13` with [`ml/requirements.txt`](ml/requirements.txt)

### Steps
1. Install dependencies:
   ```bash
   npm install
   npm --prefix client install
   ```
2. Create `.env` from `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in `SUPABASE_URL` (project origin, e.g. `https://<ref>.supabase.co`) and `SUPABASE_SERVICE_ROLE_KEY`. Run [`server/src/db/schema.sql`](server/src/db/schema.sql) in the Supabase SQL Editor.
   *(If Supabase env vars are omitted locally, the server falls back to an in-memory store for dev/testing.)*
3. Start the API and frontend in two terminals:
   ```bash
   npm start
   npm --prefix client run dev
   ```
   Open `http://localhost:5173`. Vite proxies `/api/*` to `http://localhost:3001`.

### Scheduled Cleanup of Expired Scans
Expired scans return HTTP `410` and are deleted lazily when visited. To remove unvisited expired scans on a schedule (touches `public.scans` **only**):
```bash
node --env-file-if-exists=.env server/src/db/cleanup.js
```

---

## Tests & Build

```bash
# Node test suite (30 tests — fresh-clone safe using server/test/fixtures/)
npm test

# Production frontend build
npm --prefix client run build

# Dependency security audits
npm audit
npm --prefix client audit

# Optional Python ML unit tests
python3 -m pip install -r ml/requirements.txt
python3 -m unittest discover -s ml -p "test_*.py" -v
```

Current status: **42 / 42 Node tests passing**, **7 / 7 Python tests passing**, **`0` npm audit vulnerabilities** on both server and client.

---

## Deployment (Render + Vercel + Supabase)

- **Express API → Render (Free Web Service):**
  - Root directory: *(blank — repo root, so `ml/model_no_downloads.onnx` resolves cleanly)*
  - Build: `npm install` · Start: `npm start`
  - Env vars: `SCORER_MODE=onnx`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TRUST_PROXY=1`, `CORS_ORIGIN=https://<your-vercel-domain>`
  - Note: Render free web services spin down after **15 min idle** (30–60s cold start; the UI shows a *"server is waking up"* notice after 4s).
- **React Client → Vercel (Hobby):**
  - Root directory: `client` (uses [`client/vercel.json`](client/vercel.json) SPA rewrite so refreshing `/scan/:id`, `/package/@babel%2Fcore`, or `/method` never 404s)
  - Build: `npm run build` · Output: `dist`
  - Env vars: `VITE_API_BASE_URL=https://<your-render-api>.onrender.com` (no trailing slash), plus `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for optional GitHub sign-in (**never** the service role key).
- **Database → Supabase (Free):**
  - 500 MB DB limit; pauses after **7 days of inactivity** (manually resumable in dashboard).
- **Verify `TRUST_PROXY` after deploy:** send `POST /api/scan` from two different real IPs (e.g. Wi-Fi vs mobile data) and confirm each receives its own `RateLimit-Remaining` header starting at `19`. If they share a counter, try `TRUST_PROXY=2`.

---

## Known Limitations

- **Unscoped training only:** scoped packages (`@scope/pkg`) were excluded from training due to `api.npmjs.org` bulk lookup limits; the `n=60` scoped eval set is inconclusive, so scoped packages show a **Less tested** badge.
- **1,000-download training floor not checked live:** very low-download packages can still be scored during live scans and may be less representative of the training population.
- **Finished packages can go quiet:** low release activity does not prove a package is abandoned.
- **Historical download API gaps (training screening only):** `2023-11-03` returned `0` for all 30 probed packages (~1.1% of the 90-day `2024` window), and `express` returned all-zero 90-day histories for `2019–2020`. No packages were manually patched or whitelisted.
- **Unpublished/deleted packages:** stubs (`time.unpublished` with `0` versions) and `404`s cannot be recovered from the live registry.
- **Shareable scan links:** anyone with a scan URL can view its results until the 30-day expiry.
- **No downloads chart** in v1.

---

## Roadmap

- **P0 (complete):** Home, Results, Package detail, Method, 404, Express API, ONNX serving (`lgbm-no-dl-v1`), Supabase caching & RLS, rate limiting, `semver` version allowlist, weekly expired-scan cleanup workflow, deployment live on Render + Vercel.
- **UI revamp (complete):** Developer-tool design system (`ui-revamp`): pure system fonts (no external requests), >= 4.5:1 contrast across all surfaces, non-green `Lower risk` badges (green reserved for success messages), `aria-pressed` filter buttons, `aria-hidden` decorative markers, `390px` responsive stacked cards, shared `Button`, `Notice`, `PageHeader`, `StatePanel`, `StatusBadge`, and `Layout` components.
- **P1:**
  - **F6 (complete):** GitHub sign-in via Supabase Auth (no repo access) & save projects (`/login`, `/projects`, `/projects/:id`, atomic `save_project_with_deps` RPC, 20-project cap, duplicate-save guard, survives 30-day scan expiry).
  - **F7 (complete):** Weekly re-score GitHub Actions job (`server/src/jobs/rescoreProjects.js`), `"Changed since last check"` diff (`unavailable → scored` shown as `"Now checked: <status>"`), and risk history chart (`project_history`).
  - **F8 (not built):** Weekly email digest alerts with unsubscribe.
  - **F9 (inconclusive):** `"Finished or neglected?"` hint check — labelling of `ml/f9-dev.csv` was not completed, no rule was built or evaluated (`p1-f9` branch intentionally left unmerged).
  - **F10 (not built):** GitHub issue signals.
