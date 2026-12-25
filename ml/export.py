"""Export locked model_no_downloads (LightGBM) to ONNX using onnxmltools.

Does NOT retrain or modify thresholds. Generates a full 2024 parity fixture
(all 2,413 test rows + NaN/missing-value edge cases) for onnxruntime-node testing.
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import onnxruntime as ort
import pandas as pd
from onnxmltools import convert_lightgbm
from onnxmltools.convert.common.data_types import FloatTensorType

ML_DIR = Path(__file__).resolve().parent
LOCK_JSON = ML_DIR / "m2-lock.json"
MODEL_TXT = ML_DIR / "model_no_downloads.txt"
ONNX_OUT = ML_DIR / "model_no_downloads.onnx"
DATASET_CSV = ML_DIR / "dataset.csv"
PARITY_JSON = ML_DIR / "onnx-parity-2024.json"


def band_from_score(score, thr):
    if score >= thr["high_min"]:
        return "high"
    if score >= thr["medium_min"]:
        return "medium"
    return "low"


def main():
    lock = json.loads(LOCK_JSON.read_text())
    meta = lock["models"]["model_no_downloads"]
    features = meta["features"]
    thr = meta["risk_thresholds_2022"]

    booster = lgb.Booster(model_file=str(MODEL_TXT))
    initial_type = [("input", FloatTensorType([None, len(features)]))]
    onnx_model = convert_lightgbm(
        booster,
        initial_types=initial_type,
        target_opset=15,
        zipmap=False,
    )
    ONNX_OUT.write_bytes(onnx_model.SerializeToString())

    # Evaluate Python LightGBM vs Python onnxruntime on ALL 2024 test rows.
    df = pd.read_csv(DATASET_CSV)
    test = df[df["cutoff"] == lock["test_cutoff"]].copy().reset_index(drop=True)
    X_f64 = test[features].to_numpy(dtype=np.float64)
    X_f32 = X_f64.astype(np.float32)

    py_probs = booster.predict(X_f64)
    sess = ort.InferenceSession(str(ONNX_OUT))
    input_name = sess.get_inputs()[0].name
    ort_out = sess.run(None, {input_name: X_f32})
    ort_probs = ort_out[1][:, 1]

    diffs = np.abs(py_probs - ort_probs)
    band_mismatches = sum(
        band_from_score(p, thr) != band_from_score(o, thr)
        for p, o in zip(py_probs, ort_probs)
    )

    # Synthetic missing-value (NaN) rows: all NaN + one per feature + mixed.
    base_row = X_f32[0].copy()
    nan_rows = []
    nan_labels = []
    nan_rows.append(np.full(len(features), np.nan, dtype=np.float32))
    nan_labels.append("all_nan")
    for idx, fname in enumerate(features):
        r = base_row.copy()
        r[idx] = np.nan
        nan_rows.append(r)
        nan_labels.append(f"nan_{fname}")
    X_nan = np.vstack(nan_rows)
    nan_py = booster.predict(X_nan.astype(np.float64))
    nan_ort = sess.run(None, {input_name: X_nan})[1][:, 1]
    nan_diffs = np.abs(nan_py - nan_ort)
    nan_band_mismatches = sum(
        band_from_score(p, thr) != band_from_score(o, thr)
        for p, o in zip(nan_py, nan_ort)
    )

    fixture = {
        "model_file": ONNX_OUT.name,
        "input_name": input_name,
        "features": features,
        "risk_thresholds_2022": thr,
        "python_check": {
            "rows_2024": int(len(test)),
            "max_abs_diff_2024": float(diffs.max()),
            "band_mismatches_2024": int(band_mismatches),
            "rows_nan": int(len(X_nan)),
            "max_abs_diff_nan": float(nan_diffs.max()),
            "band_mismatches_nan": int(nan_band_mismatches),
        },
        "rows_2024": [
            {
                "package": str(test.loc[i, "package"]),
                "x": [float(v) for v in X_f32[i]],
                "python_prob": float(py_probs[i]),
                "python_band": band_from_score(float(py_probs[i]), thr),
            }
            for i in range(len(test))
        ],
        "rows_nan": [
            {
                "case": nan_labels[i],
                "x": [None if np.isnan(v) else float(v) for v in X_nan[i]],
                "python_prob": float(nan_py[i]),
                "python_band": band_from_score(float(nan_py[i]), thr),
            }
            for i in range(len(X_nan))
        ],
    }
    PARITY_JSON.write_text(json.dumps(fixture) + "\n")

    print(f"Exported {ONNX_OUT} ({ONNX_OUT.stat().st_size:,} bytes)")
    print(json.dumps(fixture["python_check"], indent=2))


if __name__ == "__main__":
    main()
