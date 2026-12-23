"""規則式詐騙圖樣偵測：集資扇入（fan-in）、快速分散（fan-out）、剝洋蔥鏈（peeling chain）。

邊屬性慣例：amount（USDT 金額）、timestamp（Unix 秒）。
兩者皆為選配——缺 timestamp 時時間窗條件退化為純結構比對。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import networkx as nx

# 圖樣 → FATF《Virtual Assets Red Flag Indicators of ML/TF》（2020-09）的指標，只供參考。
# fatf-gafi.org 不允許自動讀取；類別、文字與頁碼依諾魯司法部轉載的條文核對
#（justice.gov.nr〈Virtual Asset Service Provider Policy〉第 8–10 頁，
# 註明引自 FATF 報告第 5–8 頁）。
# 對不到的一律寫「未對應」，不硬湊：
# - fan_out：最接近的「立即轉到多家 VASP」「拆成低於申報門檻的小額」，
#   本規則沒有檢查收款方是不是 VASP，也沒有檢查門檻。
# - peeling_chain：六類指標裡沒有這個圖樣。
FATF_RED_FLAGS: dict[str, tuple[str, str]] = {
    "fan_in": (
        "交易型態（所有用戶）：一段時間內多人頻繁轉入同一帳戶（原文第 8 頁）；"
        "部分對應，鏈上只看得到地址，無法確認是不同的人",
        "Transaction patterns (all users): frequent transfers to the same account by more than one "
        "person (p. 8); partial match — on-chain data shows addresses, not persons",
    ),
    "gather_scatter": (
        "交易型態（所有用戶）：多個不相關錢包小額匯入、集中後再轉到其他錢包（原文第 8 頁）；"
        "部分對應，未檢查金額大小與錢包是否相關",
        "Transaction patterns (all users): small incoming transfers from many unrelated wallets, "
        "then moved to another wallet (p. 8); partial match — amount size and wallet "
        "relationships are not checked",
    ),
    "fan_out": ("未對應", "no matching indicator"),
    "peeling_chain": ("未對應", "no matching indicator"),
}


@dataclass
class MotifHit:
    """單一圖樣命中結果。"""

    motif: str
    center: Any
    nodes: list[Any] = field(default_factory=list)
    description_zh: str = ""
    # 承擔風險的成員（計分與關聯追溯用）；nodes 則是參與圖樣的全部地址。
    # 兩者分開是因為 fan-in／集散的資金來源是被害人，而 fan-out 下游與剝洋蔥鏈是洗錢執行層。
    risky_nodes: list[Any] = field(default_factory=list)
    description_en: str = ""


def _max_distinct_in_window(
    events: list[tuple[float | None, Any]], window_seconds: float | None
) -> int:
    """滑動時間窗內最多的 distinct 對手方數；無時間資訊時全部視為同一窗。"""
    if window_seconds is None or any(ts is None for ts, _ in events):
        return len({peer for _, peer in events})
    events = sorted(events, key=lambda e: e[0])
    best = 0
    left = 0
    for right in range(len(events)):
        while events[right][0] - events[left][0] > window_seconds:
            left += 1
        best = max(best, len({peer for _, peer in events[left : right + 1]}))
    return best


def detect_fan_in(
    g: nx.DiGraph, min_degree: int = 5, window_seconds: float | None = None
) -> list[MotifHit]:
    """短時間窗內 ≥min_degree 個來源匯入同一節點（集資）。"""
    hits: list[MotifHit] = []
    for node in g.nodes():
        events = [(d.get("timestamp"), u) for u, _, d in g.in_edges(node, data=True)]
        if len({p for _, p in events}) < min_degree:
            continue
        count = _max_distinct_in_window(events, window_seconds)
        if count >= min_degree:
            sources = sorted({p for _, p in events}, key=str)
            hits.append(
                MotifHit(
                    motif="fan_in",
                    center=node,
                    nodes=[node, *sources],
                    risky_nodes=[node],
                    description_zh=(
                        f"節點 {node} 於短時間窗內接收來自 {count} 個不同地址的資金匯入，"
                        "符合集資扇入（fan-in）圖樣。"
                    ),
                    description_en=(
                        f"Node {node} received funds from {count} distinct addresses within a "
                        "short window — a fan-in collection pattern."
                    ),
                )
            )
    return hits


def detect_fan_out(
    g: nx.DiGraph, min_degree: int = 5, window_seconds: float | None = None
) -> list[MotifHit]:
    """單節點於短時間窗內拆分至 ≥min_degree 個地址（分散）。"""
    hits: list[MotifHit] = []
    for node in g.nodes():
        events = [(d.get("timestamp"), v) for _, v, d in g.out_edges(node, data=True)]
        if len({p for _, p in events}) < min_degree:
            continue
        count = _max_distinct_in_window(events, window_seconds)
        if count >= min_degree:
            targets = sorted({p for _, p in events}, key=str)
            hits.append(
                MotifHit(
                    motif="fan_out",
                    center=node,
                    nodes=[node, *targets],
                    risky_nodes=[node, *targets],
                    description_zh=(
                        f"節點 {node} 於短時間窗內快速拆分資金至 {count} 個不同地址，"
                        "符合快速分散（fan-out）圖樣。"
                    ),
                    description_en=(
                        f"Node {node} split funds to {count} distinct addresses within a short "
                        "window — a rapid fan-out pattern."
                    ),
                )
            )
    return hits


def _peel_next(g: nx.DiGraph, node: Any, keep_ratio: float) -> Any | None:
    """若 node 呈「單筆大額轉出＋至少一筆小額剝離」，回傳大額轉出的目標節點。"""
    out = list(g.out_edges(node, data=True))
    if len(out) < 2:
        return None
    amounts = [d.get("amount", 0.0) for _, _, d in out]
    total = sum(amounts)
    if total <= 0:
        return None
    best = max(range(len(out)), key=lambda i: amounts[i])
    if amounts[best] / total >= keep_ratio:
        return out[best][1]
    return None


def _is_proper_suffix(short: list[Any], long: list[Any]) -> bool:
    return len(short) < len(long) and long[-len(short) :] == short


def detect_peeling_chain(
    g: nx.DiGraph, min_hops: int = 3, keep_ratio: float = 0.8
) -> list[MotifHit]:
    """連續 ≥min_hops 跳、每跳保留 ≥keep_ratio 大額轉出＋小額剝離的鏈。"""
    chains: list[list[Any]] = []
    for start in g.nodes():
        path = [start]
        seen = {start}
        current = start
        while True:
            nxt = _peel_next(g, current, keep_ratio)
            if nxt is None or nxt in seen:
                break
            path.append(nxt)
            seen.add(nxt)
            current = nxt
        if len(path) - 1 >= min_hops:
            chains.append(path)
    maximal = [c for c in chains if not any(_is_proper_suffix(c, other) for other in chains)]
    return [
        MotifHit(
            motif="peeling_chain",
            center=chain[0],
            nodes=list(chain),
            risky_nodes=list(chain),
            description_zh=(
                f"自節點 {chain[0]} 起連續 {len(chain) - 1} 跳，每跳保留大額轉出並剝離小額，"
                "符合剝洋蔥鏈（peeling chain）圖樣。"
            ),
            description_en=(
                f"Starting at node {chain[0]}, {len(chain) - 1} consecutive hops each pass on "
                "the bulk and peel off a small amount — a peeling-chain pattern."
            ),
        )
        for chain in maximal
    ]


def detect_gather_scatter(
    g: nx.DiGraph, min_degree: int = 5, window_seconds: float | None = None
) -> list[MotifHit]:
    """集散圖樣（gather-scatter / smurfing）：同一節點先自 ≥min_degree 個來源集資，
    再拆分至 ≥min_degree 個目標——AML typology 文獻中 layering 的典型結構。

    有 timestamp 時另要求「最早流入不晚於最後流出」的時間順序。
    """
    hits: list[MotifHit] = []
    for node in g.nodes():
        in_events = [(d.get("timestamp"), u) for u, _, d in g.in_edges(node, data=True)]
        out_events = [(d.get("timestamp"), v) for _, v, d in g.out_edges(node, data=True)]
        if len({p for _, p in in_events}) < min_degree:
            continue
        if len({p for _, p in out_events}) < min_degree:
            continue
        in_count = _max_distinct_in_window(in_events, window_seconds)
        out_count = _max_distinct_in_window(out_events, window_seconds)
        if in_count < min_degree or out_count < min_degree:
            continue
        in_ts = [ts for ts, _ in in_events if ts is not None]
        out_ts = [ts for ts, _ in out_events if ts is not None]
        if in_ts and out_ts and min(in_ts) > max(out_ts):
            continue  # 全部流出都早於任何流入，不構成先集資後分散
        in_peers = {p for _, p in in_events}
        out_peers = {p for _, p in out_events}
        peers = sorted(in_peers | out_peers, key=str)
        hits.append(
            MotifHit(
                motif="gather_scatter",
                center=node,
                nodes=[node, *peers],
                risky_nodes=[node, *sorted(out_peers, key=str)],
                description_zh=(
                    f"節點 {node} 先自 {in_count} 個來源集中資金、再拆分至 "
                    f"{out_count} 個地址，符合集散（gather-scatter/smurfing）圖樣。"
                ),
                description_en=(
                    f"Node {node} first gathered funds from {in_count} sources, then split them "
                    f"to {out_count} addresses — a gather-scatter (smurfing) pattern."
                ),
            )
        )
    return hits


def detect_all(
    g: nx.DiGraph,
    min_degree: int = 5,
    window_seconds: float | None = 3600.0,
    min_hops: int = 3,
    keep_ratio: float = 0.8,
) -> list[MotifHit]:
    """一次執行全部圖樣偵測。

    節點屬性 known_entity（例：exchange_hot_wallet）代表已標註的合法實體：
    交易所熱錢包對數十名用戶批次出金，結構上與洗錢的快速分散無異，
    若不排除，所有收款用戶都會被連坐成高風險（誤報）。以該實體為中心的圖樣一律不計。
    """
    hits = [
        *detect_fan_in(g, min_degree, window_seconds),
        *detect_fan_out(g, min_degree, window_seconds),
        *detect_gather_scatter(g, min_degree, window_seconds),
        *detect_peeling_chain(g, min_hops, keep_ratio),
    ]
    return [h for h in hits if not g.nodes[h.center].get("known_entity")]
