# ruff: noqa
import pandas as pd, numpy as np, warnings

warnings.filterwarnings("ignore")
from sklearn.metrics import roc_auc_score as A
from sklearn.ensemble import HistGradientBoostingClassifier as H, RandomForestClassifier as RF
from sklearn.model_selection import GroupKFold

d = pd.read_csv("scored.csv")
d = d[d.max_tx < 1e12].reset_index(drop=True)
d["passthrough"] = d.passthrough.clip(upper=100)
y = d.y.values
print(d.y.value_counts().to_dict())
g = np.repeat(np.arange(len(d)), 1)
g = d.cut.values
rng = np.random.default_rng(0)
u = np.unique(g)
idx = {k: np.where(g == k)[0] for k in u}


def ci(p):
    p = np.asarray(p, float)
    b = []
    for _ in range(1000):
        i = np.concatenate([idx[k] for k in rng.choice(u, len(u))])
        if len(set(y[i])) == 2:
            b.append(A(y[i], p[i]))
    return f"{A(y, p):.3f} [{np.percentile(b, 2.5):.3f}, {np.percentile(b, 97.5):.3f}]"


for c in ["risk", "self", "assoc", "gnn"]:
    print("AUC", c, ci(d[c]))
print("決定", pd.crosstab(d.y, d.dec, normalize="index").round(3).to_dict("index"))
print("規則", pd.crosstab(d.y, d.rule, normalize="index").round(3).to_dict("index"))
print("GNN≥0.7", (d.gnn >= 0.7).groupby(d.y).mean().round(3).to_dict())
F = [
    "in_value",
    "out_value",
    "passthrough",
    "n_tx",
    "n_in",
    "n_out",
    "n_senders",
    "n_receivers",
    "mean_tx",
    "median_tx",
    "max_tx",
    "std_tx",
    "active_days",
    "tx_per_day",
    "dust_in",
    "dust_in_frac",
    "round_frac",
]
print(d.groupby("y")[F + ["nodes"]].median().round(2).T.to_string())
day = pd.to_datetime(d.cut, unit="ms").dt.strftime("%F").values
for nm, m in [("RF", lambda: RF(500, min_samples_leaf=3, random_state=0, n_jobs=-1))]:
    for lab, f in [("17項", F), ("加規則與GNN", F + ["risk", "gnn"])]:
        p = np.zeros(len(d))
        for a, b in GroupKFold(min(10, len(set(day)))).split(d, y, day):
            p[b] = m().fit(d[f].iloc[a], y[a]).predict_proba(d[f].iloc[b])[:, 1]
        print("自家樣本交叉驗證", nm, lab, ci(p))
z = pd.read_parquet("model_data.parquet", engine="fastparquet")
z = z[z.n_tx <= 200].copy()
z["passthrough"] = z.passthrough.clip(upper=100)
Q = [f for f in F if f != "round_frac"]
p = H(random_state=0).fit(z[Q], z.label).predict_proba(d[Q])[:, 1]
print("Zenodo 訓練直接套用(16項)", ci(p))
print(" 其 ≥0.5", pd.Series(p >= 0.5).groupby(d.y).mean().round(3).to_dict())
big = d.n_tx >= 200
print("交易 ≥200 筆占比", big.groupby(d.y).mean().round(3).to_dict())
for nm, k in [("活躍(≥200筆)", big), ("不活躍(<200)", ~big)]:
    s = d[k]
    if s.y.nunique() == 2:
        print(nm, len(s), "規則", round(A(s.y, s.risk), 3), "GNN", round(A(s.y, s.gnn), 3))

# 公平子集：兩類都交易 <200 筆（排除高頻服務地址）
s = d[~big].reset_index(drop=True)
print("子集 <200 筆", s.y.value_counts().to_dict())
rs = np.random.default_rng(1)


def bc(sub, c):
    b = []
    for _ in range(1000):
        i = rs.integers(0, len(sub), len(sub))
        q = sub.iloc[i]
        if q.y.nunique() == 2:
            b.append(A(q.y, q[c]))
    return f"{A(sub.y, sub[c]):.3f} [{np.percentile(b, 2.5):.3f}, {np.percentile(b, 97.5):.3f}]"


for c in ["risk", "gnn"]:
    print(" ", c, bc(s, c))
print("  決定", pd.crosstab(s.y, s.dec, normalize="index").round(3).to_dict("index"))
s["rf"] = 0.0
dy = pd.to_datetime(s.cut, unit="ms").dt.strftime("%F").values
for a, b in GroupKFold(10).split(s, s.y, dy):
    s.loc[b, "rf"] = (
        RF(500, min_samples_leaf=3, random_state=0, n_jobs=-1)
        .fit(s[F].iloc[a], s.y.iloc[a])
        .predict_proba(s[F].iloc[b])[:, 1]
    )
print("  樹模型", bc(s, "rf"))
s["zen"] = H(random_state=0).fit(z[Q], z.label).predict_proba(s[Q])[:, 1]
print("  Zenodo 直接套", bc(s, "zen"))
for f in ["mean_tx", "max_tx", "n_tx", "active_days"]:
    print("  單一特徵", f, bc(s, f))
