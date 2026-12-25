# DepCast

DepCast reads a project's `package.json` and ranks its **direct** npm dependencies by the risk of publishing no stable release in the next 24 months.

It uses **metadata only** (never installs or executes code from scanned packages, discards all non-dependency fields from uploads, and shows rule-based **warning signals** rather than raw percentages or claims that a package is definitely abandoned).

## Stack

- **Frontend (`client/`):** React + Vite + Tailwind (JavaScript only), React Router, TanStack Query, Recharts
- **Backend (`server/`):** Node.js + Express, `onnxruntime-node`
- **Database:** Supabase (PostgreSQL with Row Level Security on all tables; service-role key stays server-side only)
- **Shared features (`shared/features.js`):** used by both training data generation and live API scoring
- **ML training & export (`ml/`):** Python 3.13, pandas, scikit-learn, LightGBM, `onnxmltools` (training only; serving uses ONNX in Node)

## Prerequisites

- **Node.js:** `v24.x` (tested on `v24.14.1`)
- **Python (only to re-run training/export):** Python `3.13` with packages in [`ml/requirements.txt`](ml/requirements.txt)

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   npm --prefix client install
   ```
2. Configure server environment:
   ```bash
   cp .env.example .env
   ```
   Fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `.env` (never commit `.env`). Run [`server/src/db/schema.sql`](server/src/db/schema.sql) in your Supabase SQL editor to create tables, enable RLS on all 6 tables, revoke `anon`/`authenticated` access, and grant access to `service_role`.
   *(If Supabase env vars are unset locally, the API falls back to an in-memory store.)*
3. Start the API and frontend in separate terminals:
   ```bash
   npm start
   npm --prefix client run dev
   ```
   Open `http://localhost:5173`. Locally, Vite proxies `/api/*` requests to `http://localhost:3001`.

## Tests & Build

```bash
# Node tests (fresh-clone safe using committed fixtures in server/test/fixtures/)
npm test

# Frontend production build
npm --prefix client run build

# Optional Python ML unit tests (requires ml/requirements.txt)
python3 -m pip install -r ml/requirements.txt
python3 -m unittest discover -s ml -p "test_*.py" -v
```

## Model Evaluation & Selection

- **Dataset:** deterministic random sample (`seed=42`) from `all-the-package-names@2.0.2665`, filtered to unscoped packages with ≥ 1,000 downloads in the 90 days before each cutoff (`2020-01-01`, `2021-01-01`, `2022-01-01`, `2024-01-01`), at least 1 year old, and active in the prior 24 months: **9,803 rows**, **5,267 unique packages**, went-quiet rate **0.4673**.
- **Splits:** train on `2020`+`2021` (4,930 rows), tune/early-stop/set risk thresholds on `2022` (2,460 rows), evaluate **once** on held-out `2024` (2,413 rows, locked commit `59fb25d`).
- **Held-out `2024` results (tie-safe expected precision@top10%):**

| Model / Baseline | PR-AUC | Precision@10% |
|---|---:|---:|
| Rule: quiet 12 months | 0.6197 | 0.7560 |
| Rule: days since last release | 0.7447 | 0.8133 |
| **`model_no_downloads` (shipped, 8 features)** | **0.7753** | **0.8714** |
| `model_with_downloads` (locked 2022 winner, 9 features) | 0.7780 | 0.8714 |

- **Why `model_no_downloads` is shipped:** `model_with_downloads` was the locked `2022` validation winner. After seeing `2024`, we chose `model_no_downloads` (`lgbm-no-dl-v1`) purely for **serving reliability** (no runtime dependency on `api.npmjs.org` downloads API, avoiding `429` limits and historical gaps). Both models independently passed the PRD release gate with 95% package-cluster bootstrap CIs above zero on both metrics. Details: [`ml/m2-decision.md`](ml/m2-decision.md).
- **Risk bands (set on `2022` only):** High risk (top 10%), Medium risk (next 20%), Lower risk (rest). On `2024`, `model_no_downloads` gave: High `88.26%` went quiet (`9.53%` of rows), Medium `71.55%` (`19.23%`), Lower risk `32.64%` (`71.24%`).
- **Warning signals:** 3 fixed rule-based checks validated on `2020–2022` (`days_since_release >= 365`, `releases_24m <= 2`, `total_releases <= 5`). They are **not** model feature explanations.

## Known Limitations

- **Unscoped training only:** `api.npmjs.org` rejects scoped packages in bulk lookups. A small scoped evaluation-only test set (`n=60`) is **inconclusive**; scoped packages display a **Less tested** badge.
- **Download floor not checked live:** the 1,000-download training floor is not enforced during live scans.
- **Finished packages can go quiet:** low release activity does not prove a package is abandoned.
- **Historical download API quirks (training screening only):** `2023-11-03` returned `0` across all packages, and rare packages (e.g. `express` in `2019–2020`) returned all-zero 90-day windows.
- **Unpublished/deleted packages** cannot be recovered from the live registry.
- **No downloads chart** is shown in v1.
- **Operational limits:** 200 KB upload max, 200 direct dependencies per scan, 4 concurrent registry fetches, 24h metadata cache, 30-day scan expiry, anyone with a scan link can view it.

## Cleanup of Expired Scans

Expired scans return HTTP `410` and are deleted when visited. To delete unvisited expired scans on a schedule (touches `public.scans` **only**):

```bash
node --env-file-if-exists=.env server/src/db/cleanup.js
```
