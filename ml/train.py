"""M2 training and evaluation script for DepCast.

Two strict phases to keep the 2024 test set untouched until after locking:
  python3.13 ml/train.py --phase tune   # Uses 2020+2021 train and 2022 valid ONLY
  python3.13 ml/train.py --phase eval   # Evaluates once on 2024 test + scoped eval set
"""
import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import average_precision_score

ML_DIR = Path(__file__).resolve().parent
DATASET_CSV = ML_DIR / "dataset.csv"
SCOPED_CSV = ML_DIR / "scoped-test-2024.csv"
LOCK_JSON = ML_DIR / "m2-lock.json"
REPORT_JSON = ML_DIR / "m2-report.json"

TRAIN_CUTOFFS = ("2020-01-01", "2021-01-01")
VALID_CUTOFF = "2022-01-01"
TEST_CUTOFF = "2024-01-01"

FORBIDDEN_COLUMNS = {"went_quiet", "package", "publisher", "cutoff"}

FEATURES_NO_DOWNLOADS = [
    "age_days",
    "days_since_release",
    "releases_12m",
    "releases_24m",
    "total_releases",
    "median_gap_days",
    "publishers_24m",
    "dependency_count",
]
FEATURES_WITH_DOWNLOADS = FEATURES_NO_DOWNLOADS + ["downloads_90d"]

GRID = [
    {"num_leaves": nl, "min_child_samples": mcs, "learning_rate": 0.02, "n_estimators": 1500, "random_state": 42}
    for nl in (7, 15, 31)
    for mcs in (20, 50, 100)
]


def validate_feature_list(features):
    bad = FORBIDDEN_COLUMNS.intersection(features)
    if bad:
        raise ValueError(f"Forbidden columns in feature list: {sorted(bad)}")
    if len(features) != len(set(features)):
        raise ValueError("Duplicate columns in feature list")
    return True


def split_by_cutoff(df):
    train = df[df["cutoff"].isin(TRAIN_CUTOFFS)].copy()
    valid = df[df["cutoff"] == VALID_CUTOFF].copy()
    test = df[df["cutoff"] == TEST_CUTOFF].copy()
    assert not set(train["cutoff"]).intersection(valid["cutoff"])
    assert not set(train["cutoff"]).intersection(test["cutoff"])
    assert not set(valid["cutoff"]).intersection(test["cutoff"])
    return train, valid, test


def precision_at_top_k(y_true, scores, k_frac=0.10):
    """Order-invariant precision@top-k using expected precision across ties at the cutoff."""
    y = np.asarray(y_true, dtype=float)
    s = np.asarray(scores, dtype=float)
    n = len(y)
    if n == 0:
        return float("nan")
    k = max(1, int(n * k_frac))
    sorted_s = np.sort(s)[::-1]
    threshold = sorted_s[k - 1]

    above_mask = s > threshold
    tie_mask = s == threshold

    above_count = int(above_mask.sum())
    above_pos = float(y[above_mask].sum())

    tie_count = int(tie_mask.sum())
    tie_pos = float(y[tie_mask].sum())
    rem = k - above_count

    expected_pos = above_pos + rem * (tie_pos / tie_count)
    return float(expected_pos / k)


def compute_metrics(y_true, scores):
    y = np.asarray(y_true, dtype=float)
    s = np.asarray(scores, dtype=float)
    if len(y) == 0:
        return {"rows": 0, "base_rate": None, "pr_auc": None, "precision_at_10": None}
    return {
        "rows": int(len(y)),
        "base_rate": round(float(y.mean()), 4),
        "pr_auc": round(float(average_precision_score(y, s)), 4),
        "precision_at_10": round(float(precision_at_top_k(y, s, 0.10)), 4),
    }


def risk_thresholds(scores):
    """Risk bands from 2022 validation distribution: High=top 10%, Medium=next 20%, Low=rest."""
    s = np.asarray(scores, dtype=float)
    return {
        "high_min": round(float(np.quantile(s, 0.90)), 6),
        "medium_min": round(float(np.quantile(s, 0.70)), 6),
    }


def bootstrap_diff_ci(df, model_scores, base_scores, n_boot=2000, seed=42):
    """Paired bootstrap CI resampling by package for (model - baseline)."""
    rng = np.random.default_rng(seed)
    pkgs = df["package"].to_numpy()
    y = df["went_quiet"].to_numpy(dtype=float)
    ms = np.asarray(model_scores, dtype=float)
    bs = np.asarray(base_scores, dtype=float)

    pkg_to_idx = {}
    for i, p in enumerate(pkgs):
        pkg_to_idx.setdefault(p, []).append(i)
    unique_pkgs = np.array(list(pkg_to_idx.keys()))
    n_pkgs = len(unique_pkgs)

    pr_diffs = np.empty(n_boot, dtype=float)
    p10_diffs = np.empty(n_boot, dtype=float)

    for b in range(n_boot):
        sampled = rng.integers(0, n_pkgs, size=n_pkgs)
        idx = np.concatenate([pkg_to_idx[unique_pkgs[j]] for j in sampled])
        yb = y[idx]
        if yb.min() == yb.max():
            pr_diffs[b] = np.nan
            p10_diffs[b] = np.nan
            continue
        pr_diffs[b] = average_precision_score(yb, ms[idx]) - average_precision_score(yb, bs[idx])
        p10_diffs[b] = precision_at_top_k(yb, ms[idx], 0.10) - precision_at_top_k(yb, bs[idx], 0.10)

    pr_diffs = pr_diffs[~np.isnan(pr_diffs)]
    p10_diffs = p10_diffs[~np.isnan(p10_diffs)]
    return {
        "n_boot": int(n_boot),
        "unique_packages": int(n_pkgs),
        "pr_auc_diff": {
            "mean": round(float(pr_diffs.mean()), 4),
            "ci95_low": round(float(np.quantile(pr_diffs, 0.025)), 4),
            "ci95_high": round(float(np.quantile(pr_diffs, 0.975)), 4),
        },
        "precision_at_10_diff": {
            "mean": round(float(p10_diffs.mean()), 4),
            "ci95_low": round(float(np.quantile(p10_diffs, 0.025)), 4),
            "ci95_high": round(float(np.quantile(p10_diffs, 0.975)), 4),
        },
    }


def tune_variant(name, features, train, valid, model_path):
    validate_feature_list(features)
    best = None
    grid_results = []

    for params in GRID:
        model = lgb.LGBMClassifier(**params, verbose=-1)
        model.fit(
            train[features],
            train["went_quiet"],
            eval_set=[(valid[features], valid["went_quiet"])],
            eval_metric="average_precision",
            callbacks=[lgb.early_stopping(50, verbose=False)],
        )
        preds = model.predict_proba(valid[features])[:, 1]
        metrics = compute_metrics(valid["went_quiet"], preds)
        entry = {
            "params": params,
            "best_iteration": int(model.best_iteration_ or params["n_estimators"]),
            "valid_2022": metrics,
        }
        grid_results.append(entry)
        if best is None or metrics["pr_auc"] > best["valid_2022"]["pr_auc"]:
            best = entry
            best_model = model
            best_preds = preds

    best_model.booster_.save_model(str(model_path))
    return {
        "name": name,
        "features": features,
        "model_file": model_path.name,
        "best_params": best["params"],
        "best_iteration": best["best_iteration"],
        "valid_2022": best["valid_2022"],
        "risk_thresholds_2022": risk_thresholds(best_preds),
        "grid_results": grid_results,
    }


def run_tune():
    validate_feature_list(FEATURES_NO_DOWNLOADS)
    validate_feature_list(FEATURES_WITH_DOWNLOADS)

    df = pd.read_csv(DATASET_CSV)
    # Strictly load train + valid ONLY in tuning phase.
    train = df[df["cutoff"].isin(TRAIN_CUTOFFS)].copy()
    valid = df[df["cutoff"] == VALID_CUTOFF].copy()
    assert not set(train["cutoff"]).intersection(valid["cutoff"])

    print(f"[TUNE] Train rows (2020+2021): {len(train)}, Valid rows (2022): {len(valid)}")
    print(f"[TUNE] Valid 2022 base rate: {valid['went_quiet'].mean():.4f}")

    base_quiet12 = compute_metrics(valid["went_quiet"], (valid["releases_12m"] == 0).astype(int))
    base_days = compute_metrics(valid["went_quiet"], valid["days_since_release"])
    base_days_thresholds = risk_thresholds(valid["days_since_release"])

    no_dl = tune_variant(
        "model_no_downloads",
        FEATURES_NO_DOWNLOADS,
        train,
        valid,
        ML_DIR / "model_no_downloads.txt",
    )
    with_dl = tune_variant(
        "model_with_downloads",
        FEATURES_WITH_DOWNLOADS,
        train,
        valid,
        ML_DIR / "model_with_downloads.txt",
    )

    # Select primary candidate strictly by 2022 validation PR-AUC.
    primary = with_dl["name"] if with_dl["valid_2022"]["pr_auc"] > no_dl["valid_2022"]["pr_auc"] else no_dl["name"]

    lock = {
        "locked_at": datetime.now(timezone.utc).isoformat(),
        "train_cutoffs": list(TRAIN_CUTOFFS),
        "valid_cutoff": VALID_CUTOFF,
        "test_cutoff": TEST_CUTOFF,
        "train_rows": int(len(train)),
        "valid_rows": int(len(valid)),
        "primary_model": primary,
        "baselines_valid_2022": {
            "rule_quiet_12m": base_quiet12,
            "rule_days_since_release": base_days,
            "rule_days_since_release_thresholds_2022": base_days_thresholds,
        },
        "models": {
            "model_no_downloads": no_dl,
            "model_with_downloads": with_dl,
        },
    }
    LOCK_JSON.write_text(json.dumps(lock, indent=2) + "\n")

    print(f"[TUNE] baseline quiet_12m (2022): {base_quiet12}")
    print(f"[TUNE] baseline days_since_release (2022): {base_days}, thresholds={base_days_thresholds}")
    print(f"[TUNE] model_no_downloads (2022): {no_dl['valid_2022']}, best_iter={no_dl['best_iteration']}, thresholds={no_dl['risk_thresholds_2022']}")
    print(f"[TUNE] model_with_downloads (2022): {with_dl['valid_2022']}, best_iter={with_dl['best_iteration']}, thresholds={with_dl['risk_thresholds_2022']}")
    print(f"[TUNE] Locked primary model on 2022: {primary}")
    print(f"[TUNE] Saved {LOCK_JSON}")


def get_git_info():
    try:
        commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
        dirty = subprocess.check_output(["git", "status", "--porcelain"], text=True).strip()
        return {"commit": commit, "dirty": bool(dirty)}
    except Exception:
        return {"commit": None, "dirty": None}


def eval_slice(name, df, models):
    y = df["went_quiet"]
    out = {
        "rows": int(len(df)),
        "base_rate": round(float(y.mean()), 4) if len(df) else None,
        "rule_quiet_12m": compute_metrics(y, (df["releases_12m"] == 0).astype(int)),
        "rule_days_since_release": compute_metrics(y, df["days_since_release"]),
    }
    scores_out = {"rule_days_since_release": df["days_since_release"].to_numpy(dtype=float)}
    for mname, (booster, features) in models.items():
        s = booster.predict(df[features])
        out[mname] = compute_metrics(y, s)
        scores_out[mname] = s
    return out, scores_out


def run_eval():
    lock = json.loads(LOCK_JSON.read_text())
    git_info = get_git_info()

    df = pd.read_csv(DATASET_CSV)
    train, _, test = split_by_cutoff(df)
    train_pkgs = set(train["package"])

    models = {}
    for mname, meta in lock["models"].items():
        validate_feature_list(meta["features"])
        booster = lgb.Booster(model_file=str(ML_DIR / meta["model_file"]))
        models[mname] = (booster, meta["features"])

    slices = {
        "all_test_2024": test,
        "downloads_ge_13000": test[test["downloads_90d"] >= 13000].copy(),
        "absent_from_training": test[~test["package"].isin(train_pkgs)].copy(),
    }

    if SCOPED_CSV.exists():
        scoped_df = pd.read_csv(SCOPED_CSV)
        slices["scoped_eval_2024"] = scoped_df

    slice_results = {}
    all_test_scores = None
    for sname, sdf in slices.items():
        res, sc = eval_slice(sname, sdf, models)
        slice_results[sname] = res
        if sname == "all_test_2024":
            all_test_scores = sc

    bootstrap = {}
    for mname in models:
        bootstrap[mname] = bootstrap_diff_ci(
            test,
            all_test_scores[mname],
            all_test_scores["rule_days_since_release"],
            n_boot=2000,
            seed=42,
        )

    primary_name = lock["primary_model"]
    all_res = slice_results["all_test_2024"]
    base_res = all_res["rule_days_since_release"]
    prim_res = all_res[primary_name]

    gate_pass = (
        prim_res["pr_auc"] > base_res["pr_auc"]
        and prim_res["precision_at_10"] > base_res["precision_at_10"]
    )

    secondary_name = [k for k in models if k != primary_name][0]
    sec_res = all_res[secondary_name]
    sec_gate_pass = (
        sec_res["pr_auc"] > base_res["pr_auc"]
        and sec_res["precision_at_10"] > base_res["precision_at_10"]
    )

    report = {
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
        "git": git_info,
        "primary_model_locked_on_2022": primary_name,
        "risk_thresholds_from_2022": {
            "rule_days_since_release": lock["baselines_valid_2022"]["rule_days_since_release_thresholds_2022"],
            "model_no_downloads": lock["models"]["model_no_downloads"]["risk_thresholds_2022"],
            "model_with_downloads": lock["models"]["model_with_downloads"]["risk_thresholds_2022"],
        },
        "slices": slice_results,
        "bootstrap_vs_days_since_release_all_test_2024": bootstrap,
        "prd_release_gate": {
            "rule": "Primary model selected on 2022 must beat rule_days_since_release on BOTH PR-AUC and precision@top10% on all 2024 test rows.",
            "primary_model": primary_name,
            "primary_pr_auc_diff": round(prim_res["pr_auc"] - base_res["pr_auc"], 4),
            "primary_precision_at_10_diff": round(prim_res["precision_at_10"] - base_res["precision_at_10"], 4),
            "passed": bool(gate_pass),
            "secondary_model_for_transparency": {
                "model": secondary_name,
                "pr_auc_diff": round(sec_res["pr_auc"] - base_res["pr_auc"], 4),
                "precision_at_10_diff": round(sec_res["precision_at_10"] - base_res["precision_at_10"], 4),
                "would_pass": bool(sec_gate_pass),
            },
        },
    }
    REPORT_JSON.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--phase", choices=["tune", "eval"], required=True)
    args = parser.parse_args()
    if args.phase == "tune":
        run_tune()
    else:
        run_eval()


if __name__ == "__main__":
    main()
