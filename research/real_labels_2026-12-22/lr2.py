# ruff: noqa
exec(open("lr.py").read().split("for cap in")[0])
q = z[(z.n_tx < 200) & (z.n_tx > 0)]
tr = q.t < "2026-01-01"
k = d.n_tx < 200
a = X(q)
mu, sd = a[tr].mean(0), a[tr].std(0)
m = L(max_iter=5000, C=1.0).fit((a[tr] - mu) / sd, q.label[tr])
p = m.predict_proba((a - mu) / sd)[:, 1][~tr.values]
y = q.label[~tr].values
pd_ = m.predict_proba((X(d[k]) - mu) / sd)[:, 1]
yd = d.y[k].values
rng = np.random.default_rng(0)
b = [
    A(yd[i], pd_[i])
    for i in (rng.integers(0, len(yd), len(yd)) for _ in range(2000))
    if len(set(yd[i])) == 2
]
print(
    "訓練",
    int(tr.sum()),
    "測試",
    len(y),
    "AUC",
    round(A(y, p), 3),
    "| 我的低頻樣本",
    len(yd),
    round(A(yd, pd_), 3),
    np.percentile(b, [2.5, 97.5]).round(3),
)
for t in (0.3, 0.5, 0.7, 0.8, 0.9):
    print(
        t,
        "公開集 命中",
        round((p[y == 1] >= t).mean(), 2),
        "誤報",
        round((p[y == 0] >= t).mean(), 2),
        "| 我的樣本 命中",
        round((pd_[yd == 1] >= t).mean(), 2),
        "誤報",
        round((pd_[yd == 0] >= t).mean(), 2),
    )
json.dump(
    {
        "meta": {
            "data": "Muhammad, Alsafi & Iqbal (2026), Zenodo 10.5281/zenodo.24031003, CC BY 4.0",
            "train_before": "2026-01-01",
            "n_train": int(tr.sum()),
            "max_transfers": 200,
            "test_auc_public": round(float(A(y, p)), 3),
            "test_auc_own": round(float(A(yd, pd_)), 3),
            "n_own": int(len(yd)),
            "own_ci95": [round(float(v), 3) for v in np.percentile(b, [2.5, 97.5])],
        },
        "features": N,
        "mean": mu.round(6).tolist(),
        "std": sd.round(6).tolist(),
        "coef": m.coef_[0].round(6).tolist(),
        "intercept": round(float(m.intercept_[0]), 6),
    },
    open("behaviour_freeze.json", "w"),
    ensure_ascii=False,
    indent=1,
)
