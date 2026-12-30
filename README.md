# 鏈鏡 ChainLens

**基於社會網路分析之虛擬資產詐騙金流偵測平台**

**2026 台北金融科技獎 金融創新獎－校園組 優勝**；2026-12-18 於台北金融科技展（世貿一館）上台領獎並做主舞台 Demo，12/18–19 於 AW06 攤位展示（[活動與照片](https://zuemen.net/events#fintech-taipei-2026)）。

**線上 Demo：<https://chain-lens-beta.vercel.app>**（出金審查情境、金流圖譜工作台、研究成果；API 文件在 [`/docs`](https://chain-lens-beta.vercel.app/docs)）。Demo 情境為合成劇本資料。

**Demo 影片**（約 2 分鐘，動畫解說＋示範站真實錄影片段，情境皆為合成資料）：<https://zuemen.net/projects#chainlens>

ChainLens 以社會網路分析（SNA）與洗錢圖樣偵測虛擬資產詐騙金流，服務對象為台灣 VASP 業者的法遵篩查。核心賣點是**可解釋性**：每個風險判定都附帶結構證據——中心性異常、社群歸屬、資金路徑圖樣——而非黑箱分數。

**三條線分清楚：**
- **即時出金審查**（API `/screen`、網站、Streamlit）＝**雙引擎**：規則引擎（洗錢圖樣規則＋SNA 結構分數＋資金路徑風險傳導）＋ **GNN 模型（GraphSAGE＋reverse message passing，純 numpy 推論，可跑在 serverless）**。GNN 判定 ≥ 0.70 且規則放行時，只能把「放行」升為「加強審查」，不能單獨暫緩、也不能降級；暫緩必須有可稽核的證據鏈與 STR 草稿，最後由法遵人員決定（`chainlens/explain/screening.py` 的 `MODEL_ESCALATE_THRESHOLD`）。
  - **金額納入分數**：結構分數＝1 −（1 − 自身）×（1 − 關聯），再依申請金額對數加權：綜合＝結構 ×（1 + 0.15 × 金額係數），係數從 1,000 USDT 的 0 到 100 萬 USDT 的 1。只加不減、最多 +15%，且與結構分數成正比，乾淨地址金額再大也不會因此升級。8 個情境的三級處置不變（招牌情境結構 0.73 → 綜合 0.83；`tests/test_amount_weight.py` 鎖定）。
  - **旅行規則欄位核對**（合成資料）：出金前核對收付款人資訊；《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 7 條第 1 項第 3 款規定雙方姓名或名稱、錢包資訊，「移轉虛擬資產價值逾新臺幣三萬元時」再加出生日期與地址（自然人）或官方辨識編號（法人）等；第 4 款「未能依前三款規定辦理時，不得執行虛擬資產之移轉」。缺漏就把處置改成暫緩並寫明缺哪一欄，分數不變。匯率寫死 33.135（臺灣銀行美金即期賣出，2026/12/30）。見 `docs/decisions/2026-12-30-travel-rule-check.md`。
  - **警方通報地址監控**（合成清單）：比對目標地址與上游 4 階是否在司法警察機關通報清單上，標「條文已公布、尚未施行」。依據《虛擬資產服務法》第 43 條第 4 項「虛擬資產服務商於接獲司法警察機關之通報時，應對通報之虛擬資產地址持續監控」（115 年 7 月 22 日制定公布，施行日期由行政院定之）。條文要求監控，所以只標示命中、不改處置。見 `docs/decisions/2026-12-30-police-watchlist.md`。
  - **人工確認＋稽核紀錄**（網站出金審查頁）：法遵人員按「核定放行／維持暫緩／退回補件／核定申報（STR）」。系統判定暫緩時放行按鈕停用；加強審查沒填理由不能放行；每個動作寫一列稽核紀錄（時間、情境／地址、系統判定、分數、動作、理由、操作者），可匯出 CSV（UTF-8 BOM）。**示範用：紀錄只存在瀏覽器 localStorage**，不上傳。規則是純函式 `web/src/review/audit.ts`。
  - **STR 草稿**中英文都標「草稿，非官方申報格式」；核定申報後顯示「核定後 2 個營業日」倒數（依《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 12 條第 2 項第 2 款；只跳過週六日，未扣國定假日）。
- **GNN 即時模型的訓練資料是隨機化的合成劇本圖**（`chainlens/models/train_structural.py`），只看任何交易圖都算得出的結構特徵、不看地址名稱；**在真實地址上的鑑別力很弱（AUC 0.59，見下方「真實地址實測」）**。
- **Elliptic GCN／GraphSAGE**＝在 Elliptic 公開資料集上的**離線研究基準**（165 維交易特徵、PyTorch Geometric），與即時模型分開；下方「模型指標」即此基準。

## 系統架構

```mermaid
flowchart LR
    subgraph 資料層
        A[Elliptic Data Set<br/>203k 節點 BTC 交易圖] --> C
        B[TronGrid API<br/>TRC-20 USDT 2-hop 圖] --> C
    end
    subgraph 分析層
        C[NetworkX 圖] --> D[SNA 指標<br/>degree / PageRank / k-core / betweenness]
        C --> E[Louvain 社群偵測]
        C --> F[詐騙圖樣規則<br/>fan-in / fan-out / peeling chain]
    end
    subgraph 模型層
        C --> S[GNN 模型（第二引擎）<br/>結構特徵 GraphSAGE・numpy 推論]
        D --> G[Elliptic 離線基準<br/>GCN / GraphSAGE・PyTorch Geometric]
    end
    subgraph 解釋與服務層
        D & E & F & G --> H[風險證據產生器<br/>結構證據 + 中文調查敘事]
        H --> K[出金審查引擎<br/>關聯追溯 + 風險融合 + STR 草稿]
        S -->|只能升為加強審查| K
        H --> I[FastAPI POST /score]
        H --> J[Streamlit 工作台<br/>出金審查 Demo + PyVis 互動圖譜]
        K --> J
    end
```

## 快速開始（5 個指令）

```bash
git clone https://github.com/zuemen/ChainLens.git && cd ChainLens
make setup        # uv sync 安裝依賴（需先安裝 uv：pip install uv）
make test         # pytest 208 項全過（2026-12-30；前端 vitest 另 126 項；不依賴大資料集）
make api          # FastAPI 於 http://localhost:8000（/docs 看 OpenAPI）
make app          # Streamlit 工作台（離線可用內建範例圖）
```

## Elliptic 資料集下載（訓練用，選配）

模型訓練基準使用 [Elliptic Data Set](https://www.kaggle.com/datasets/ellipticco/elliptic-data-set)（203k 節點比特幣交易圖，licit/illicit 標註）。資料集需自行從 Kaggle 下載：

1. 申請 Kaggle API token（Account → Create New API Token），放到 `~/.kaggle/kaggle.json`
2. 執行：

```bash
make download-data
# 等同：uv run --with kaggle kaggle datasets download -d ellipticco/elliptic-data-set -p data/raw --unzip
```

3. 確認 `data/raw/` 有三個 CSV：`elliptic_txs_features.csv`、`elliptic_txs_classes.csv`、`elliptic_txs_edgelist.csv`
4. 訓練：`make train`（或 `uv run python -m chainlens.models.train --model sage --use-sna`）

若 `data/raw/` 沒有資料集，`make train` 會自動改用合成小圖冒煙驗證管線（指標不具意義）。

## 模型指標（illicit 類別）

遵守 Elliptic 官方時間切分（train ≤ 34 期 / test ≥ 35 期）避免資料洩漏。

| 模型 | 特徵 | Precision | Recall | F1 | PR-AUC |
|---|---|---|---|---|---|
| GCN | 原始 165 維 | 0.480 | 0.535 | 0.506 | 0.524 |
| GraphSAGE | 原始 165 維 | 0.581 | 0.666 | 0.620 | 0.671 |
| GraphSAGE | 原始 + SNA 特徵（消融） | 0.552 | 0.660 | 0.601 | 0.648 |
| GraphSAGE + RMP | 原始 165 維 | 0.707 | 0.621 | **0.661** | **0.692** |
| Random Forest | 原始 165 維 | **0.907** | **0.725** | **0.806** | **0.795** |

> 訓練設定：CPU、200 epochs、hidden 64、lr 0.01、加權 CrossEntropy（逆類別頻率）、weight decay 5e-4、seed 42；SNA 特徵＝in/out degree、PageRank、k-core、近似 betweenness（64 源點）z-score。五列為同一次完整資料集實測（2026-07-03）。

> 驗證：`make eval`（`python -m chainlens.models.evaluate`）直接載入 `checkpoints/` 重算，Random Forest、GraphSAGE＋RMP、GCN 三列與上表一致，並輸出逐時間段 F1 至 `research/results/checkpoint_eval.json`。`checkpoints/sage.pt` 已被 SNA 消融版本覆蓋，GraphSAGE 原始版一列為訓練當時紀錄。

> 逐期觀察：測試期第 35–42 期 Random Forest F1 為 0.78–0.97；**第 43 期起三個模型同時跌到接近 0**（Weber et al. 2019 指出該期起暗網市場關閉、行為型態改變）。只靠歷史標註訓練的模型追不上手法轉變，這是即時審查改以結構圖樣主動偵測的原因。網站研究成果頁有互動圖。

> 與文獻一致的兩個結論：**Random Forest 仍是最強基線**（重現 Weber et al. 2019 的 RF≈0.79–0.83），且 **reverse message passing（AAAI 2024 Multi-GNN）讓 GraphSAGE F1 +4.1pp**（0.620→0.661）——有向交易圖的入邊/出邊訊號確實互補。詳見 [docs/RESEARCH.md](docs/RESEARCH.md)。

> 消融觀察：串接 SNA 特徵未提升 F1（0.601 vs 0.620）——GNN 的訊息傳遞已隱含學到局部結構。SNA 在本系統的價值在**可解釋層**：風險證據面板以中心性百分位、社群風險佔比與圖樣命中產生人讀得懂的調查敘事（見下方截圖），此為純 GNN 分數無法提供的。

其他可用訓練選項（研究驅動，見 [docs/RESEARCH.md](docs/RESEARCH.md)）：

```bash
uv run python -m chainlens.models.train --model rf          # Random Forest 基線（Weber 2019 最強基線 F1≈0.788）
uv run python -m chainlens.models.train --model sage-rmp    # GraphSAGE + reverse message passing（AAAI 2024 Multi-GNN）
uv run python -m chainlens.models.train --model sage --loss focal   # Focal Loss 處理極度不平衡
```

## 真實地址實測（2026-12-22）

凍結組：從 Tether 凍結的 TRON 地址隨機抽 110 個，實際用到的觀察截點落在 2026-06-16～12-12，**只看凍結前的轉帳**。對照組：同一時間前 0～7 天內，隨機一筆 1,000 USDT 以上轉帳的收款地址 110 個。220 個裡 1 個當機沒有分數、5 個金額異常，排除後剩 107 對 107。AUC 0.5 等於丟銅板。

| 方法 | 全部 214 個 | 只看同樣的 116 個低頻地址 |
| :-- | :-- | :-- |
| 規則引擎總分 | 0.37（0.30–0.44） | 0.34（0.25–0.43） |
| GNN（合成劇本圖訓練） | 0.59（0.50–0.68） | 0.74（0.64–0.83） |
| 對照：只看「單筆最大金額」一個數字 | — | 0.86（0.79–0.92） |
| 上線的行為相似度（邏輯迴歸，只用公開標註訓練） | 高頻地址不給分 | **0.90（0.83–0.96）** |
| 隨機森林，17 個收付行為數字，照日期分組交叉驗證（**沒有上線**） | 0.87（0.82–0.92） | 0.87（0.79–0.94） |

表內是 AUC 與 95% 信賴區間。兩欄樣本不同，不能直接互比。規則總分整段低於 0.5，代表方向相反，不只是分不出來。

- 規則引擎會把 81% 的一般地址判成「暫緩」，後來被凍結的只有 55%：一般活躍地址幾乎都符合「多個來源匯入」。所以**規則與 GNN 分數在真實地址上只用來看結構，不能判斷好壞**。
- **目前不能說行為模型比簡單規則好**：它只比「單筆最大金額」高 0.04，95% 區間是 −0.03～0.11，包含 0。
- 行為相似度以 0.8 為界（116 個低頻地址）：

  | | 判像 | 判不像 |
  | :-- | :-- | :-- |
  | 後來被凍結 81 | 61 | 20 |
  | 一般 35 | 5 | 30 |

  命中 75%，漏抓 25%（95% 區間 17%–35%），誤報 14%（95% 區間 6%–29%）。特徵組合、筆數上限和這個門檻都在看過這批樣本後才定，數字可能偏樂觀，要換一批地址重測。凍結組有 72 個也出現在公開資料集裡（都不在訓練段）。
- 漏抓率與樣本數、日期、門檻來由也寫在「查任意地址」與「出金審查」的結果下方；畫面上的百分比由 `web/src/content/realTest.ts` 的計數算出，不手打。
- **214 個裡有 98 個（46%）不給分數**，因為最近 200 筆已滿；一般地址有 67% 不給分，凍結地址有 24%。
- 樣本裡七成是凍結地址，真實世界低得多。假設每 100 個地址有 1 個會被凍結，照上面的命中與誤報率，每 100 個警報大約只有 5 個是真的。
- **限制**：凍結組沒有金額下限，對照組要剛收到 1,000 USDT 以上，兩組抽法不同；凍結不等於詐騙，也不等於台灣的詐騙；凍結偏向大額地址；樣本小、只有 TRON USDT；對照組可能混有尚未被發現的地址。
- 訓練資料：Muhammad, Alsafi & Iqbal (2026)，[Zenodo 24031003](https://zenodo.org/records/24031003)，CC BY 4.0。腳本在 [`research/real_labels_2026-12-22/`](research/real_labels_2026-12-22/)。

## 研究基礎與 Roadmap

本專案的設計選擇與改進方向根據對 14 個主流研究方向的深度調查（Elliptic/Elliptic2 基準、
IBM Multi-GNN、時序 GNN、洗錢 typology、異質性 GNN、GNN 可解釋性、LLM+圖、TRON/USDT 實證、
商用系統、聯邦/隱私 AML 等），完整定位、五大領域痛點對應表與 Roadmap 見
**[docs/RESEARCH.md](docs/RESEARCH.md)**；逐項結構化調查結果在 `research/`。

## Demo 截圖

Streamlit 工作台含兩種模式：**出金審查 Demo**（50 萬 USDT 攔阻情境：決策卡 → 關聯路徑高亮圖譜 → STR 草稿下載，展演口白見 [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)）與**金流圖譜工作台**（自由探索）。

內建範例圖（含集資扇入、快速分散、剝洋蔥鏈三種圖樣）：

![workbench example](docs/images/workbench_example.png)

## API 範例

```bash
# 離線範例圖（無需網路 / API key）
curl -X POST http://localhost:8000/score \
  -H "Content-Type: application/json" \
  -d '{"address": "TScamCollector001", "mode": "example"}'

# TRON 即時 2-hop 圖（建議設定 TRONGRID_API_KEY，見 .env.example）
curl -X POST http://localhost:8000/score \
  -H "Content-Type: application/json" \
  -d '{"address": "T你的地址", "mode": "tron"}'
```

回應格式：`{target, risk_score, label, evidence[]}`，`evidence` 含 `top_features`、`centrality_percentile`、`community_risk_ratio`、`motif_hits[]` 與中文調查敘事 `narrative_zh`。

## 詐騙圖樣規則

| 圖樣 | 定義 |
|---|---|
| 集資扇入 fan-in | 短時間窗內 ≥N 個來源匯入同一節點 |
| 快速分散 fan-out | 單節點快速拆分至 ≥N 個新地址 |
| 集散 gather-scatter | 同一節點先集資後分散（smurfing/layering 典型結構，含時間順序檢查） |
| 剝洋蔥鏈 peeling chain | 連續 ≥K 跳、每跳保留大額轉出＋小額剝離 |

## 專案結構

```
chainlens/
├── data/        # elliptic.py（CSV→PyG/NetworkX）、tron.py（TronGrid 2-hop 抓取）、
│                # scenario.py（50 萬 USDT 出金攔阻劇本圖）
├── sna/         # metrics.py、community.py（Louvain）、motifs.py（圖樣規則）
├── models/      # gcn.py、sage.py、train.py（時間切分訓練 + SNA 消融）
├── explain/     # evidence.py（結構證據 + 中文敘事）、
│                # screening.py（出金審查：關聯追溯 + 風險融合 + STR 草稿）
├── api/         # main.py（FastAPI /score）
└── app/         # workbench.py（Streamlit 雙模式：出金審查 Demo + 金流圖譜工作台）
```

## 部署

### Vercel（FastAPI 風險評分 API，最省事）

API 執行路徑不依賴 torch（僅 `train.py` 需要，已改延遲載入），故可塞進 serverless。FastAPI app 進入點為 `chainlens/api/main.py`（由 `pyproject.toml` 的 `[tool.vercel] entrypoint` 指向），`vercel.json` 設定該檔的記憶體/timeout，並附**輕量** `requirements.txt`（不含 torch/streamlit，約 180MB，符合 250MB 上限）。

```bash
npm i -g vercel        # 若未安裝
vercel                 # 首次：連結專案
vercel --prod          # 正式部署 → https://<你的專案>.vercel.app
```

- 於 Vercel 專案 Settings → Environment Variables 填 `TRONGRID_API_KEY`（選配）、`CHAINLENS_API_KEY`（選配，設定後 `/score` 需帶 `X-API-Key`）。
- 端點：`/` 是 Demo 網站（`public/`，由 `npm --prefix web run build:site` 產生，見下方「Demo 網站」；若部署時沒有 `public/` 才導向 `/docs`），`POST /screen`、`POST /score`、`/health`、`/docs` 為 API。試打：`curl -X POST https://<你的專案>.vercel.app/score -H "Content-Type: application/json" -d '{"address":"TScamCollector001","mode":"example"}'`
- **限制**：Vercel 跑的是 API＋Demo 網站（含雙引擎出金審查；GNN 以 numpy 推論，不需 torch）。elliptic 訓練模式（載 203k 圖）與 **Streamlit 視覺工作台**需常駐/重依賴，無法上 serverless。
- **視覺 Demo 最簡單的免費去處**：[Streamlit Community Cloud](https://share.streamlit.io)——連 GitHub、主檔選 `chainlens/app/workbench.py`、免 Docker 一鍵上線。

### Demo 網站（web/）

**預設部署方式：與 API 同源。** `npm --prefix web run build:site` 把前端建置到 repo 根目錄的 `public/`（已入版控），
FastAPI 在 `/` 提供網站、前端路由（`/screening` 等）回 `index.html`，API 路由與 `/docs` 不變。
push 到 main 後 Vercel 自動部署，同一個網址同時是網站與 API，前端以同源相對路徑呼叫 API，不需要 CORS 設定。
**改了 `web/` 之後要重跑 `build:site` 並把 `public/` 一起 commit**，否則線上仍是舊版頁面。

以下「獨立 Vercel 專案」為備選部署方式（前端走 CDN、無冷啟動），兩者可並存：

`web/` 是對外的 Demo 網站（Vite + React），部署為**獨立的 Vercel 專案**，
與 API 專案分開，避免動到 API 的框架偵測設定。

Vercel 專案設定：

| 欄位 | 值 |
|---|---|
| Root Directory | `web` |
| Framework Preset | Vite |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| 環境變數 | `VITE_API_BASE` = API 專案網址（例：`https://chain-lens-beta.vercel.app`） |

API 專案需設定 `CHAINLENS_CORS_ORIGINS` 為網站網址（逗號分隔可多個）；
未設定時預設全開。

本機開發：

```bash
make api                      # 終端機 A：FastAPI 於 :8000
cd web && cp .env.example .env  # 把 VITE_API_BASE 改成 http://localhost:8000
npm install && npm run dev    # 終端機 B：Vite 於 :5173
```

### Render / Railway（整包 API + Streamlit，含視覺 Demo）

專案含 `Dockerfile`（API 與 Streamlit 共用一份映像，啟動指令切換）與 `render.yaml`（Render Blueprint，一鍵起兩個服務）。

**Render**：Dashboard → New → Blueprint → 選本 repo，`render.yaml` 會自動建立 `chainlens-api`（FastAPI，healthcheck `/health`）與 `chainlens-app`（Streamlit）兩個 web 服務；於各服務 Environment 分頁填入 `TRONGRID_API_KEY`（選配）與 `CHAINLENS_API_KEY`（選配，設定後 `/score` 需帶 `X-API-Key` 標頭）。

**Railway**：自動偵測 `Dockerfile`。預設 `CMD` 跑 FastAPI；要另起 Streamlit 服務時，新增一個 service 指向同 repo，start command 設為：

```bash
streamlit run chainlens/app/workbench.py --server.address 0.0.0.0 --server.port $PORT --server.headless true
```

**本機 Docker 驗證**：

```bash
docker build -t chainlens .
docker run -p 8000:8000 chainlens                        # API → http://localhost:8000/docs
docker run -p 8501:8000 -e PORT=8000 chainlens \
  sh -c "streamlit run chainlens/app/workbench.py --server.address 0.0.0.0 --server.port \$PORT"
```

> 平台以 `$PORT` 注入實際埠,容器一律綁 `0.0.0.0:$PORT`。映像含完整 ML 依賴(torch 等),非 Vercel serverless（其 250MB 上限裝不下 torch）。

## 開發

- 套件管理：[uv](https://docs.astral.sh/uv/)；lint：`make lint`（ruff）；測試：`make test`（pytest，全部使用小型合成圖 fixture）
- 環境變數範本見 `.env.example`；secrets 絕不入版控
- CI：GitHub Actions（ruff + pytest）

## 免責聲明

本專案為學術研究與競賽展示用途，風險分數與調查敘事僅供參考，**不構成投資建議、法律意見或合規判定**。實際法遵決策請諮詢專業人士並遵循主管機關規範。

公開 Demo 站的「查真實地址」頁會即時讀 TRON 公開資料，只給名單、凍結事實與研究訊號；工作台不開放即時查詢。所有情境（含 `TOtcOut01`、`TRelay03` 等地址名）皆為合成劇本；GNN 即時模型在合成劇本圖上訓練，真實地址實測結果見「真實地址實測」。

## License

MIT © ChainLens Team
