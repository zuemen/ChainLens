# ruff: noqa
import pandas as pd,numpy as np,json
from sklearn.metrics import roc_auc_score as A
d=pd.read_csv("scored.csv");print("全部",len(d));d=d[d.max_tx<1e12]
print("可用",len(d),"不給分",(d.n_tx>=200).groupby(d.y).agg(['sum','count']).to_dict())
s=d[d.n_tx<200].reset_index(drop=True);y=s.y.values
B=json.load(open("../../chainlens/models/weights/behaviour_freeze.json"))
X=np.column_stack([np.log1p(s[f[4:]]) for f in B["features"]])
p=1/(1+np.exp(-(((X-B["mean"])/B["std"])@B["coef"]+B["intercept"])))
print("模型",round(A(y,p),3))
for f in["max_tx","mean_tx","in_value"]:
    v=s[f].values;rng=np.random.default_rng(0);b=[]
    for _ in range(4000):
        i=rng.integers(0,len(y),len(y))
        if len(set(y[i]))==2:b.append(A(y[i],p[i])-A(y[i],v[i]))
    print(f,round(A(y,v),3),"模型差",round(A(y,p)-A(y,v),3),np.percentile(b,[2.5,97.5]).round(3))
print("0.8 混淆",pd.crosstab(y,p>=.8).to_dict())
t=(p>=.8)[y==1].mean();f=(p>=.8)[y==0].mean()
print("1%精確率",round(.01*t/(.01*t+.99*f),3))
