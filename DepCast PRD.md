# DepCast: Product Requirements Document

Version 1.0 · 25 December 2026 · Owner: Malavya Mankar

## 1. Summary

DepCast is a web app that reads a project's `package.json` and flags dependencies that may stop being maintained. Each flagged package comes with a risk band and plain-language signals.

## 2. Problem

Apps depend on packages maintained by other people. When a package goes quiet, bugs and security problems may stay unfixed, and developers often notice late.

## 3. Users

| User | Need |
|---|---|
| Student or solo developer | "Is anything in my project risky?" |
| Small team lead | "What should we replace first?" |
| Open-source maintainer | "Has any dependency changed since last week?" |

## 4. Goals and non-goals

**Goals (v1)**
- Scan an uploaded `package.json` and rank its direct dependencies by inactivity risk.
- Explain each result in plain language.
- Re-score saved projects weekly and show what changed.

**Non-goals (v1)**
- Detecting malware or vulnerabilities with our own model.
- Indirect (transitive) dependencies.
- Reading the user's source code.
- Automatically replacing packages.
- Ecosystems other than npm.

## 5. What the score means

"Inactivity risk" is the chance that a package which is still releasing will publish no stable release in the next 24 months. It does not prove a package is abandoned: finished packages can also be quiet.

| Status | When |
|---|---|
| Low / Medium / High | Package is at least 1 year old and released in the last 24 months |
| Already quiet | No stable release in 24 months (a fact, not a prediction) |
| Too new | Less than 1 year old |
| Unavailable | Not on the public registry, or the fetch failed |

A deprecated package shows a "Deprecated" tag next to any status.

## 6. Features

P0 = needed for v1. P1 = after v1 works.

| ID | Feature | Priority | Done when |
|---|---|---|---|
| F1 | Upload or paste `package.json` | P0 | Invalid JSON shows a clear error |
| F2 | Scan and score dependencies | P0 | 50 cached packages return in under 5 s |
| F3 | Results list with filters | P0 | Sorted by risk, runtime before development |
| F4 | Package detail with signals | P0 | Shows up to 3 signals and the release history |
| F5 | Method and accuracy page | P0 | Shows real test results, including the baseline |
| F6 | Sign in and save projects | P1 | A user sees only their own projects |
| F7 | Weekly re-score and change list | P1 | Band changes appear on the project page |
| F8 | Email alerts | P1 | One digest a week, with unsubscribe |
| F9 | "Finished or abandoned?" label | P1 | Checked against 100 hand-labelled packages |
| F10 | GitHub issue signals | P1 | Improves the held-out result, or is dropped |

## 7. Pages

### 7.1 Home `/`
- Headline: "Which of your dependencies may go quiet?"
- One-line explanation
- Upload box and paste box, with a **Scan** button
- **Try a sample project** button
- Note: what is read and what is stored
- Links: Method, Sign in

### 7.2 Results `/scan/:id`
- Summary cards: High, Medium, Low, Already quiet, Not scored
- Table: package, declared version, type (runtime or development), status, last release, top signal
- Filters: status and type; search by name
- **Save project** and **Export CSV**
- States: loading with progress count, partial failure with retry, empty file

The `:id` is a long random value, because anyone with the link can see the result.

### 7.3 Package detail `/package/:name`
- Name, description, links to npm and the repository
- Status and the date it was scored
- Up to 3 signals, such as "No release for 14 months"
- Chart: releases per quarter (no downloads chart in v1)
- Publishers over the last 24 months (count only)
- Line: "This is a warning to check, not a verdict."

### 7.4 My projects `/projects` (P1)
- Project cards: name, last scan, count by status
- **New scan**, **Delete project**

### 7.5 Project detail `/projects/:id` (P1)
- Latest results table
- "Changed since last week"
- Risk history chart
- Alert on/off switch

### 7.6 Method `/method`
- What the score means and does not mean
- Data sources and attribution
- Training and test dates
- PR-AUC and precision at top 10%, next to the simple rule
- Known limitations

### 7.7 Sign in `/login` (P1)
- GitHub sign-in through Supabase Auth, requesting no repository access. Stores email and basic GitHub profile only.

### 7.8 Not found `*`
- Short message and a link home

## 8. User flows

1. **First scan:** Home → upload → Results → Package detail.
2. **Save:** Results → Sign in → project saved.
3. **Return:** Email digest → Project detail → changed package.

## 9. Framework and stack

| Layer | Choice |
|---|---|
| Frontend | React + Vite + Tailwind, JavaScript |
| Routing and data | React Router, TanStack Query |
| Charts | Recharts |
| Backend | Node.js + Express |
| Database and auth | Supabase (PostgreSQL) |
| Training | Python, pandas, LightGBM |
| Serving the model | ONNX with `onnxruntime-node` |
| Weekly job | GitHub Actions schedule |
| Hosting | Vercel (frontend), Render (API) |

Check current free-tier limits before deploying.

```
depcast/
  client/src/{pages,components,api}
  server/src/{routes,services,model,db}
  shared/features.js      # used by training data and the API
  ml/{collect.mjs,dataset.mjs,train.py,export.py}
```

## 10. API

| Method | Path | Returns |
|---|---|---|
| POST | `/api/scan` | `{ scanId }` |
| GET | `/api/scan/:id` | progress and results |
| GET | `/api/package/:name` | detail and history (URL-encode scoped names) |
| POST | `/api/projects` | saved project (auth) |
| GET | `/api/projects/:id` | project and changes (auth) |

Result item:

```json
{
  "name": "example-pkg",
  "type": "runtime",
  "status": "high",
  "lastRelease": "2025-10-02",
  "signals": ["No release for 14 months"],
  "scoredAt": "2026-12-25",
  "modelVersion": "rule-1"
}
```

## 11. Data model

| Table | Key fields |
|---|---|
| `packages` | name, metadata, fetched_at |
| `snapshots` | package, date, features, score, status, model_version |
| `scans` | id, results, created_at |
| `projects` | id, user_id, name |
| `project_dependencies` | project_id, package, version, type |
| `alerts` | project_id, package, old_status, new_status |

## 12. Model requirements

- **Splits by date:** train 2020 and 2021, tune 2022, test 2024.
- **No leakage:** features use only information from before the cutoff.
- **Baseline:** rank by days since last release.
- **Release gate:** use LightGBM only if it beats the baseline on PR-AUC and precision at top 10%. Otherwise ship the baseline and say so on the Method page.
- **Swappable scorer:** the API calls one `score(features)` function, so rule and model are interchangeable.
- **Signals:** ONNX returns a score, not reasons. In v1, signals are fixed rules on feature values and must be labelled "signals", not "why the model decided".
- **Current state:** `model_no_downloads` (`lgbm-no-dl-v1`) is shipped and passed the release gate on the held-out `2024` test set (PR-AUC `0.7753` / P@10% `0.8714` vs baseline `0.7447` / `0.8133`). `model_with_downloads` was the locked `2022` winner; `model_no_downloads` was shipped for serving reliability.

## 13. Other requirements

- **Privacy:** read only dependency names and versions; discard the rest of the file. Skip private and local packages.
- **Security:** limit upload size to 200 KB, rate-limit scans, keep keys on the server, use Supabase row-level security.
- **Reliability:** cache for 24 hours; retry with backoff; show partial results.
- **Accessibility:** status shown as text as well as colour; keyboard usable; works on mobile.

## 14. Success measures

- The release gate result, reported honestly.
- At least 95% of public dependencies in 10 sample projects get a status.
- 5 developers complete a scan without help.
- At least 3 of them say one result was worth checking.

## 15. Milestones

| Week | Deliverable |
|---|---|
| 1 | Dataset of 5,000+ packages |
| 2 | Model against baseline; gate decision |
| 3 | API, scorer, F1 to F4 |
| 4 | UI polish, F5, testing, deploy |
| Later | P1 features |

## 16. Risks

| Risk | Response |
|---|---|
| Model loses to the simple rule | Ship the rule with good explanations |
| Finished packages flagged as risky | Wording, hand labels, F9 |
| Biased package sample | Filter by popularity at each cutoff |
| API limits or changes | Cache; keep each source behind its own module |
| Similar tools exist | Focus on clear explanations and change tracking |

## 17. Open questions

1. Training popularity floor: resolved at 1,000 downloads in the preceding 90 days (not checked live).
2. Scan expiry: resolved — scan results expire and are deleted after 30 days.
3. Are email alerts needed, or is the in-app change list enough?
