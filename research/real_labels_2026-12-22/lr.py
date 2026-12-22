# ruff: noqa
import pandas as pd, numpy as np, warnings, json

warnings.filterwarnings("ignore")
from sklearn.linear_model import LogisticRegression as L
from sklearn.ensemble import RandomForestClassifier as RF
from sklearn.metrics import roc_auc_score as A

z = pd.read_parquet("model_data.parquet", engine="fastparquet")
z["t"] = pd.to_datetime(z.frozen_time, utc=True)
d = pd.read_csv("scored.csv")
d = d[d.max_tx < 1e12].reset_index(drop=True)
print(z[["n_tx", "tx_per_day", "active_days"]].describe().round(1).to_string())
print(
    "round_frac 定義差異",
    z.groupby("label").round_frac.median().to_dict(),
    d.groupby("y").round_frac.median().to_dict(),
)
lo = lambda x: np.log1p(x)
X = lambda q: np.c_[
    lo(q.in_value),
    lo(q.out_value),
    lo(q.n_in),
    lo(q.n_out),
    lo(q.n_senders),
    lo(q.n_receivers),
    lo(q.mean_tx),
    lo(q.max_tx),
    lo(q.std_tx.fillna(0)),
    lo(q.active_days),
]
N = [
    "log_in_value",
    "log_out_value",
    "log_n_in",
    "log_n_out",
    "log_n_senders",
    "log_n_receivers",
    "log_mean_tx",
    "log_max_tx",
    "log_std_tx",
    "log_active_days",
]
for cap in (200, 1e9):
    q = z[z.n_tx <= cap]
    tr = q.t < "2026-01-01"
    for nm, ix in [("全部", range(10)), ("均額+最大+筆數+天數", [2, 3, 6, 7, 9])]:
        ix = list(ix)
        a = X(q)[:, ix]
        mu, sd = a[tr].mean(0), a[tr].std(0)
        m = L(max_iter=2000).fit((a[tr] - mu) / sd, q.label[tr])
        p = m.predict_proba((a - mu) / sd)[:, 1]
        pd_ = m.predict_proba((X(d)[:, ix] - mu) / sd)[:, 1]
        lowk = d.n_tx < 200
        print(
            cap,
            nm,
            "公開集測試",
            round(A(q.label[~tr], p[~tr]), 3),
            "我的樣本",
            round(A(d.y, pd_), 3),
            "低頻",
            round(A(d.y[lowk], pd_[lowk]), 3),
            "門檻0.5 命中/誤擋",
            round((pd_[d.y == 1] >= 0.5).mean(), 2),
            round((pd_[d.y == 0] >= 0.5).mean(), 2),
        )
        print("   係數", dict(zip([N[i] for i in ix], m.coef_[0].round(2))))
