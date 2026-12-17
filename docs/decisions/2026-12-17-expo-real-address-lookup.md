# 2026-12-17 展前：查任意真實地址＋3 步試玩＋Agentic Web 段

本人 12/17 指示：「要能隨便輸一個地址到產出」，取代先前「公開站不開放即時查詢」。

## 做了什麼
- `POST /lookup`（`chainlens/api/lookup.py`、`chainlens/data/facts.py`）：公開唯讀、不需金鑰。
  - 事實：OFAC SDN 地址快照（`chainlens/data/ofac_snapshot.json`，0xB10C 擷取版 commit 2026-11-20、下載 2026-12-02，MIT）；
    TRON 即時讀 USDT 合約 `isBlackListed`＋凍結事件快照（`usdt_freeze_events.json`，區塊 87,112,352–88,460,687，2026-12-01 擷取）；
    以太坊即時讀 9 個穩定幣合約凍結函式，兩個公開節點交叉（12/18 起「已凍結」與「未凍結」都需兩節點一致）。資料與做法移植自本作者 TwoRights 專案（唯讀參考）。
  - 模型訊號：僅 TRON USDT，TronGrid 抓該地址與最多 8 個對手方的進出轉帳（無金鑰走匿名限速）→ 規則引擎＋GNN。措辭為「結構訊號」，不出處置；`neutral_zh` 拿掉劇本用語。
  - 防濫用：每 IP 8 次／60 秒、完整結果快取 10 分鐘、同時查詢上限 4、抓圖時限 28 秒（抓不完回部分結果並標示）、`CHAINLENS_LOOKUP_ENABLED=0` 可關閉。
- 前端 `/check`（查地址）、首頁 PlayCard 與 Agentic Web 段、`/play` 3 步試玩、能做／不能做改成新事實。
- `/screen` 與 8 個劇本情境完全未動（實測 0.73／0.98／0.26 不變）。

## 已知限制
- 限速與快取在單一 serverless 實例記憶體內，不跨實例。
- 真實高流量地址規則結構分數常接近 1（劇本校準），所以頁面先放免責說明，不下結論。
- 沒有交易所熱錢包的示範按鈕：參考專案沒有附出處的熱錢包地址，不自編。

## 12/18 審查退回後的修正（rebase 到 origin/main e50a5a0）
- 併入 main 的中英切換與移除比賽／校系標示；Check、Play、ScopeNote、AgenticNext、PlayCard 全部接 `t(中文, English)`。
  後端 `/lookup` 成對提供 `*_en`（reason、signals、gnn_facts、caveat、partial、transfer_note、decision_note、problem、OFAC note、節點 narrative／role），英文同樣不用 high/medium/low risk、fraud、laundering。
- `Check.tsx`：`run()` 一開始就設 `ran.current = true`，第一次查詢不會再因 `?address=` 自動查詢送第二次 POST（測試斷言 `postLookup` 只呼叫一次）。
- 真實地址金流圖用 `scheme="neutral"`：圖例「查詢的地址／結構分數 ≥0.7／≥0.4／其他」；劇本頁的 `role`／`risk` 圖例不動。
- `tron._fetch_transfers` 遇 429 照 Retry-After（0.5–3 秒，預設 1.5 秒）退避重試一次；部分結果的原因分「TronGrid 限流（429）」「讀取失敗」「查詢時限到」照實寫，不再一律寫「時間內」。
- 拿掉沒有公開出處的「一般活躍地址」示範按鈕；保留凍結、OFAC（TRON／以太坊）、凍結後解除。
- 用字：「往上 2 階」改為「該地址與最多 8 個對手方的進出轉帳」；OFAC「名單日期」改「0xB10C 擷取版日期」（那是 0xB10C commit 日期，不是 OFAC 發布日）；Agentic Web 三張卡標「規劃中，尚未上線」。
- 手機：示範按鈕 `min-h-[44px]`；捲到結果改在 commit 後執行並扣掉固定頁首實際高度；頁首導覽在英文 390px 改為可換行（5 個項目放不下一行）。
- 驗證：`/screen` 8 個情境本機與正式站逐一比對，分數與處置完全相同；畫面（隱藏頁首後）390／1440 共 16 張中 15 張逐像素相同，情境 8 在 1440 只有 984 個像素的反鋸齒差異（最大差 73／255），版面尺寸相同。
  情境 7 圖上非目標節點 TSupport03 的分數本機 0.8961、正式站 0.8982，origin/main 在本機也是 0.8961，屬平台浮點差異，與本次改動無關。

## 上線前要注意
- 公開站無金鑰時 TronGrid 匿名限速容易 429；`TRONGRID_API_KEY` 由本人自行申請並設定在 Vercel 環境變數（程式不需改）。
- 本機 Node 25 跑 vitest 需 `NODE_OPTIONS=--no-experimental-webstorage`（Node 25 內建 localStorage 蓋掉 jsdom 的），CI 不受影響。
