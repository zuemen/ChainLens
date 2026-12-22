# 真實地址實測腳本

順序：`fetch.py 110`（唯讀抓 TronGrid，種子 20261222）→ `score.py`（跑鏈鏡）→ `ana.py`（比較）→ `lr2.py`（訓練並匯出 `behaviour_freeze.json`，需要從 Zenodo 24031003 下載 `model_data.parquet`）。

`score.py` 要用修正前的版本（70448a1）才會得到 README 表中規則與 GNN 的數字。原始轉帳與地址清單不放進 repo。

`baseline.py`：重算上線模型與「單筆最大金額」的差距、0.8 門檻的混淆矩陣，以及 1% 比例下的換算。
