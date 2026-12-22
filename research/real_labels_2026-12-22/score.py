# ruff: noqa
import json, sys, time, numpy as np, pandas as pd, warnings

warnings.filterwarnings("ignore")
from chainlens.data.tron import build_graph_from_transfers as B
from chainlens.explain.screening import screen_withdrawal as S

D = json.load(open("data.json"))
R = []


def feat(a, c):
    i = [t for t in c if t[2] == a]
    o = [t for t in c if t[1] == a]
    v = np.array([t[3] for t in c])
    iv = np.array([t[3] for t in i]) if i else np.zeros(1)
    span = max(1, (max(t[4] for t in c) - min(t[4] for t in c)) / 86400)
    I = sum(t[3] for t in i)
    O = sum(t[3] for t in o)
    return dict(
        in_value=I,
        out_value=O,
        passthrough=O / I if I else 0,
        n_tx=len(c),
        n_in=len(i),
        n_out=len(o),
        n_senders=len({t[1] for t in i}),
        n_receivers=len({t[2] for t in o}),
        mean_tx=v.mean(),
        median_tx=np.median(v),
        max_tx=v.max(),
        std_tx=v.std(ddof=1) if len(v) > 1 else 0.0,  # 和公開訓練資料同定義
        active_days=(max(t[4] for t in c) - min(t[4] for t in c)) / 86400,  # 首筆到末筆
        tx_per_day=len(c) / span,
        dust_in=int((iv < 1).sum()) if i else 0,
        dust_in_frac=float((iv < 1).mean()) if i else 0,
        round_frac=float(((v >= 100) & (v % 100 == 0)).mean()),
    )


t0 = time.time()
for n, r in enumerate(D):
    a = r["address"]
    s = {}
    for t in r["center"] + [x for v in r["neigh"].values() for x in v]:
        s[(t[0], t[1], t[2], t[3])] = t
    g = B(
        [
            dict(tx_id=t[0], **{"from": t[1], "to": t[2]}, amount=t[3], timestamp=t[4])
            for t in s.values()
        ]
    )
    amt = r.get("trig_amt") or max(t[3] for t in r["center"])
    try:
        x = S(g, a, amt)
    except Exception as e:
        print("err", a[:6], repr(e)[:150])
        continue
    x = x if isinstance(x, dict) else x.to_dict() if hasattr(x, "to_dict") else x.__dict__
    m = x.get("model") or {}
    R.append(
        dict(
            address=a,
            cut=r["cut"],
            y=r["y"],
            nodes=len(g),
            risk=x["risk_score"],
            self=x["self_score"],
            assoc=x["association_score"],
            rule=x.get("rule_decision"),
            dec=x["decision"],
            gnn=m.get("score") if isinstance(m, dict) else getattr(m, "score", None),
            **feat(a, r["center"]),
        )
    )
d = pd.DataFrame(R)
d.to_csv("scored.csv", index=False)
print(len(d), round(time.time() - t0), "秒")
