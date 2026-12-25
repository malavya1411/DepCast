# M2 Model Selection Decision Note

- **Date:** 2026-12-25
- **Original lock file (unchanged):** `ml/m2-lock.json` (committed at `59fb25df0135dc4c506a19d1cd447e20255c856d`)
- **Locked 2022 validation winner:** `model_with_downloads` (9 features, PR-AUC `0.7941`, precision@top10% `0.8780` on `2022-01-01`)
- **Shipped model for M3:** `model_no_downloads` (8 features, no `downloads_90d`)

## Why we are shipping `model_no_downloads`

This decision was made **after seeing the `2024` test results**, purely for **serving reliability** (not to chase higher test metrics):

1. Both models passed the PRD release gate independently on `2024-01-01` vs `rule: days since release` (PR-AUC `0.7447`, precision@top10% `0.8133`):
   - `model_with_downloads`: PR-AUC `0.7780` (+0.0333), precision@top10% `0.8714` (+0.0581), 95% bootstrap CI `[+0.0167, +0.0500]` / `[+0.0083, +0.1120]`.
   - `model_no_downloads`: PR-AUC `0.7753` (+0.0306), precision@top10% `0.8714` (+0.0581), 95% bootstrap CI `[+0.0160, +0.0463]` / `[+0.0124, +0.1203]`.
2. Shipping `model_no_downloads` removes the runtime dependency on `api.npmjs.org/downloads` during live scans, avoiding:
   - Aggressive HTTP `429` rate limits,
   - Rejection of scoped packages in bulk lookups,
   - Rare historical zero-download bugs (e.g. `express` in 2019–2020) and the `2023-11-03` outage.
3. No retraining and no threshold changes were performed. The locked `2022` thresholds for `model_no_downloads` stay unchanged:
   - **High:** `>= 0.825608`
   - **Medium:** `>= 0.688842` and `< 0.825608`
   - **Low:** `< 0.688842`

## 2024 test distribution using locked 2022 thresholds (`model_no_downloads`)

| Band | Rows | Share of `2024` rows | Went quiet | Went-quiet rate |
|---|---:|---:|---:|---:|
| **High** | 230 | 9.53% | 203 | 88.26% |
| **Medium** | 464 | 19.23% | 332 | 71.55% |
| **Low** | 1,719 | 71.24% | 561 | 32.64% |
| **Total** | 2,413 | 100.00% | 1,096 | 45.42% |
