import pandas as pd, lightgbm as lgb
from sklearn.metrics import average_precision_score

df = pd.read_csv("dataset.csv")
train = df[df.cutoff.isin(["2020-01-01", "2021-01-01"])]
valid = df[df.cutoff == "2022-01-01"]
test = df[df.cutoff == "2024-01-01"]
X = [c for c in df.columns if c not in ("package", "cutoff", "downloads_90d", "publisher", "went_quiet")]

model = lgb.LGBMClassifier(n_estimators=1000, learning_rate=0.02, num_leaves=15,
                           min_child_samples=30, verbose=-1)
model.fit(train[X], train.went_quiet, eval_set=[(valid[X], valid.went_quiet)],
          eval_metric="average_precision", callbacks=[lgb.early_stopping(50)])

def report(name, score):
    top = test.assign(s=score).nlargest(max(1, len(test) // 10), "s")
    print(f"{name}: PR-AUC={average_precision_score(test.went_quiet, score):.3f} "
          f"precision@top10%={top.went_quiet.mean():.3f}")

print(f"test base rate: {test.went_quiet.mean():.3f}")
report("rule: quiet 12 months", (test.releases_12m == 0).astype(int))
report("rule: days since release", test.days_since_release)
report("LightGBM", model.predict_proba(test[X])[:, 1])
model.booster_.save_model("model.txt")
