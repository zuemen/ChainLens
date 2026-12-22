"""TronGrid TRC-20 USDT 轉帳抓取器：以指定地址為中心建 2-hop 金流圖。

- API key 讀環境變數 TRONGRID_API_KEY；無 key 時降級為匿名限速模式（每請求延遲）
- 回應 JSON 快取於 data/cache/，離線或重複查詢直接讀快取
- 無網路時可改用 load_example_graph() 內建範例圖
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

import httpx
import networkx as nx

USDT_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"  # TRON 主網 USDT
BASE_URL = "https://api.trongrid.io/v1/accounts/{address}/transactions/trc20"
PAGE_LIMIT = 200  # TronGrid 單頁上限
ANON_DELAY_SECONDS = 0.5  # 無 API key 時的匿名限速延遲
RATE_LIMIT_BACKOFF_SECONDS = 1.5  # 遇 HTTP 429 且沒有 Retry-After 時的退避秒數
# 快取目錄可經 CHAINLENS_CACHE_DIR 覆寫（serverless 需指向可寫的 /tmp）
DEFAULT_CACHE_DIR = Path(os.getenv("CHAINLENS_CACHE_DIR", "data/cache"))
DEFAULT_CACHE_TTL_SECONDS = 24 * 3600  # 鏈上金流持續變動，快取一天後過期重抓
# v2 起帶 tx_id 以去重；v3 起排除 Approval；v4 起記中心頁是否抓滿；
CACHE_FORMAT_VERSION = 4  # 舊格式快取一律視為失效

# TRON 主網地址：T 開頭 Base58（34 字元）
TRON_ADDRESS_RE = re.compile(r"^T[1-9A-HJ-NP-Za-km-z]{33}$")
# 快取檔名/URL 安全字元：僅允許英數，杜絕路徑穿越與 URL 注入
_SAFE_ADDRESS_RE = re.compile(r"^[A-Za-z0-9]+$")


def is_valid_tron_address(address: str) -> bool:
    """是否為合法 TRON 主網地址格式。"""
    return bool(TRON_ADDRESS_RE.match(address))


def _parse_transfers(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """TronGrid trc20 回應 → 標準化轉帳列表（金額換算小數、時間戳 ms→s）。"""
    transfers: list[dict[str, Any]] = []
    for item in payload.get("data", []):
        # 這個端點也會回傳授權（Approval），那不是資金移動；無上限授權的 value 是 2**256-1，
        # 當成轉帳會讓金額爆掉。沒有 type 欄位的舊回應照舊視為轉帳。
        if item.get("type", "Transfer") != "Transfer":
            continue
        token = item.get("token_info") or {}
        try:
            decimals = int(token.get("decimals", 6))
            transfers.append(
                {
                    "tx_id": item.get("transaction_id"),  # 供跨地址抓取去重
                    "from": item["from"],
                    "to": item["to"],
                    "amount": int(item["value"]) / 10**decimals,
                    "timestamp": int(item["block_timestamp"]) // 1000,
                }
            )
        except (KeyError, TypeError, ValueError):
            continue  # 略過缺欄位或格式錯誤的紀錄
    return transfers


def _dedupe_transfers(transfers: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """去除跨地址抓取的重複轉帳（center↔neighbor 的同一筆會出現在兩邊的回應）。

    同一筆交易可以一次轉給多人（批次付款），所以有 tx_id 時也要連收付雙方與金額一起比；
    缺 tx_id 時退回 (from, to, amount, timestamp) 四元組。
    """
    seen: set[Any] = set()
    unique: list[dict[str, Any]] = []
    for t in transfers:
        key = (t.get("tx_id") or t["timestamp"], t["from"], t["to"], t["amount"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(t)
    return unique


def _fetch_transfers(
    address: str, api_key: str | None, client: httpx.Client
) -> list[dict[str, Any]]:
    """抓取單一地址的 TRC-20 USDT 轉帳（單頁，最多 200 筆）。"""
    headers = {"TRON-PRO-API-KEY": api_key} if api_key else {}
    if not api_key:
        time.sleep(ANON_DELAY_SECONDS)
    for attempt in range(2):
        response = client.get(
            BASE_URL.format(address=address),
            params={
                "only_confirmed": "true",
                "limit": PAGE_LIMIT,
                "contract_address": USDT_CONTRACT,
            },
            headers=headers,
            timeout=15.0,
        )
        if response.status_code != 429 or attempt:
            break
        # TronGrid 限流：照 Retry-After（上限 3 秒）退避後重試一次，仍 429 就交給呼叫端
        time.sleep(_retry_after_seconds(response))
    response.raise_for_status()
    payload = response.json()
    transfers = _parse_transfers(payload)
    # 用「原始回應筆數」判斷這一頁有沒有滿：濾掉授權後再數，會把抓滿的頁誤認成看完整了
    if len(payload.get("data", [])) >= PAGE_LIMIT:
        for t in transfers:
            t["page_full"] = True
    return transfers


def _retry_after_seconds(response: httpx.Response) -> float:
    """429 的退避秒數：照 Retry-After（秒），限 0.5–3 秒；沒有就用預設退避秒數。"""
    try:
        wait = float(response.headers.get("Retry-After", ""))
    except ValueError:
        wait = RATE_LIMIT_BACKOFF_SECONDS
    return min(max(wait, 0.5), 3.0)


def is_rate_limited(exc: BaseException) -> bool:
    """是否為 TronGrid 限流（HTTP 429）造成的失敗。"""
    return isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429


def build_graph_from_transfers(transfers: list[dict[str, Any]]) -> nx.DiGraph:
    """轉帳列表 → 有向圖；平行轉帳聚合為單邊（金額加總、取最早時間戳）。

    邊上另留 transfers＝[(金額, 時間戳), …] 逐筆明細，給需要筆數與單筆金額的行為模型用。
    """
    g = nx.DiGraph()
    for t in transfers:
        u, v = t["from"], t["to"]
        if g.has_edge(u, v):
            data = g[u][v]
            data["amount"] += t["amount"]
            data["timestamp"] = min(data["timestamp"], t["timestamp"])
            data["transfers"].append((t["amount"], t["timestamp"]))
        else:
            g.add_edge(
                u,
                v,
                amount=t["amount"],
                timestamp=t["timestamp"],
                transfers=[(t["amount"], t["timestamp"])],
            )
    return g


def _read_cache(cache_file: Path, ttl_seconds: float) -> list[dict[str, Any]] | None:
    """讀取快取；過期、舊格式（無版本標記）或損毀時回 None 觸發重抓。"""
    if not cache_file.exists():
        return None
    if time.time() - cache_file.stat().st_mtime > ttl_seconds:
        return None
    try:
        payload = json.loads(cache_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict) or payload.get("version") != CACHE_FORMAT_VERSION:
        return None  # v1 舊快取帶有重複轉帳（金額灌水），一律失效
    return payload.get("transfers", [])


def fetch_two_hop_graph(
    address: str,
    api_key: str | None = None,
    cache_dir: Path | None = DEFAULT_CACHE_DIR,
    max_neighbors: int = 8,
    cache_ttl_seconds: float = DEFAULT_CACHE_TTL_SECONDS,
    deadline: float | None = None,
) -> nx.DiGraph:
    """以 address 為中心抓取 2-hop USDT 金流圖（對手方最多 max_neighbors 個）。

    address 僅允許英數字元（快取檔名與 URL 皆直接使用，防路徑穿越/注入）；
    API/前端入口應另以 is_valid_tron_address 做完整格式驗證。

    deadline（time.monotonic() 時刻）：超過就停止抓下一個對手方，回傳已抓到的部分，
    並在 g.graph["partial"] 標示；部分結果不寫入快取。g.graph["neighbors_fetched"]／
    ["neighbors_total"] 記錄第 2 階實際抓了幾個對手方，g.graph["skipped"] 記錄沒抓到的原因
    （deadline＝時限到、rate_limited＝TronGrid 429 退避重試後仍被限流、error＝其他讀取錯誤）。
    """
    if not _SAFE_ADDRESS_RE.match(address):
        raise ValueError(f"地址含非法字元：{address!r}")
    cache_file = cache_dir / f"{address}_2hop.json" if cache_dir else None
    transfers = _read_cache(cache_file, cache_ttl_seconds) if cache_file else None
    partial = False
    fetched = total = None
    # 第 2 階沒抓到的原因：時限到（deadline）、TronGrid 限流（rate_limited）、其他讀取錯誤（error）
    skipped = {"deadline": 0, "rate_limited": 0, "error": 0}
    if transfers is None:
        with httpx.Client() as client:
            transfers = _fetch_transfers(address, api_key, client)
            neighbors: list[str] = []
            for t in transfers:
                peer = t["to"] if t["from"] == address else t["from"]
                if peer != address and peer not in neighbors:
                    neighbors.append(peer)
            total = min(len(neighbors), max_neighbors)
            fetched = 0
            for peer in neighbors[:max_neighbors]:
                if deadline is not None and time.monotonic() >= deadline:
                    partial = True
                    break
                try:
                    # page_full 只代表中心地址那一頁；對手方的頁滿不滿與它無關
                    transfers.extend(
                        {**t, "page_full": False} for t in _fetch_transfers(peer, api_key, client)
                    )
                except httpx.HTTPError as exc:
                    if deadline is None:
                        raise
                    partial = True  # 有時限的呼叫（公開查詢）：單一對手方失敗不拖垮整張圖
                    skipped["rate_limited" if is_rate_limited(exc) else "error"] += 1
                    continue
                fetched += 1
            skipped["deadline"] = total - fetched - skipped["rate_limited"] - skipped["error"]
        transfers = _dedupe_transfers(transfers)
        if cache_file and not partial:
            # 快取為選配加速；唯讀檔案系統（如 Vercel serverless，除 /tmp 外唯讀）
            # 寫入失敗不應中斷評分，靜默略過即可
            try:
                cache_file.parent.mkdir(parents=True, exist_ok=True)
                cache_file.write_text(
                    json.dumps(
                        {"version": CACHE_FORMAT_VERSION, "transfers": transfers},
                        ensure_ascii=False,
                    ),
                    encoding="utf-8",
                )
            except OSError:
                pass
    g = build_graph_from_transfers(transfers)
    g.graph["center"] = address
    g.graph["partial"] = partial
    g.graph["center_page_full"] = any(t.get("page_full") for t in transfers)
    g.graph["neighbors_fetched"] = fetched
    g.graph["neighbors_total"] = total
    g.graph["skipped"] = skipped
    return g


def load_example_graph() -> nx.DiGraph:
    """內建離線範例圖：含集資扇入、快速分散與剝洋蔥鏈三種圖樣＋正常交易背景。"""
    g = nx.DiGraph()
    t0 = 1_750_000_000
    center = "TScamCollector001"
    for i in range(8):
        g.add_edge(f"TVictim{i:02d}", center, amount=500.0 + i * 40, timestamp=t0 + i * 90)
    hub = "TLaunderHub001"
    g.add_edge(center, hub, amount=3800.0, timestamp=t0 + 900)
    for i in range(6):
        g.add_edge(hub, f"TMule{i:02d}", amount=600.0, timestamp=t0 + 1000 + i * 40)
    # 剝洋蔥鏈：自 TMule00 起，每跳保留 90% 轉出＋10% 剝離
    previous = "TMule00"
    for i, amount in enumerate([540.0, 486.0, 437.4]):
        nxt = f"TPeel{i:02d}"
        g.add_edge(previous, nxt, amount=amount, timestamp=t0 + 1400 + i * 120)
        g.add_edge(previous, f"TSide{i:02d}", amount=amount / 9, timestamp=t0 + 1410 + i * 120)
        previous = nxt
    # 正常交易背景
    g.add_edge("TShopA", "TShopB", amount=25.0, timestamp=t0 + 50)
    g.add_edge("TShopB", "TShopC", amount=12.5, timestamp=t0 + 500)
    g.graph["center"] = center
    return g
