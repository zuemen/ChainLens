"""警方通報地址監控清單比對（合成清單）。

依據（2026-12-30 於全國法規資料庫逐字核對）：
《虛擬資產服務法》第 43 條第 4 項
https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0400163&flno=43
「主管機關應協助司法警察機關向虛擬資產服務商調閱虛擬資產高風險地址資料，並督導虛擬資產
服務商配合司法警察機關建立聯防通報機制；虛擬資產服務商於接獲司法警察機關之通報時，應對
通報之虛擬資產地址持續監控。」
狀態：115 年 7 月 22 日制定公布；第 56 條「施行日期，由行政院定之」，法規資料庫標示
「本法規部分或全部條文尚未生效，最後生效日期：未定」。所以畫面一律標「條文已公布、尚未施行」。

條文要求的是「持續監控」，不是凍結或拒絕出金：這裡只標出命中，處置不因此改變。
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import networkx as nx

LAW_ZH = "《虛擬資產服務法》第 43 條第 4 項"
LAW_EN = "Article 43(4), Virtual Asset Service Act (Taiwan)"
LAW_URL = "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0400163&flno=43"
STATUS_ZH = "條文已公布、尚未施行（115 年 7 月 22 日制定公布；施行日期由行政院定之）"
STATUS_EN = (
    "Enacted but not yet in force (promulgated 22 July 2026; the Executive Yuan has not set "
    "the effective date)"
)
DEFAULT_PATH = Path(__file__).resolve().parents[1] / "data" / "police_watchlist_synthetic.json"


@lru_cache(maxsize=4)
def load_watchlist(path: str = str(DEFAULT_PATH)) -> dict[str, Any]:
    """讀合成清單；回傳 {note_zh, note_en, generated_at, entries}。"""
    return json.loads(Path(path).read_text(encoding="utf-8"))


def match_watchlist(
    g: nx.DiGraph,
    target: Any,
    watchlist: dict[str, Any] | None = None,
    max_hops: int = 4,
) -> dict[str, Any]:
    """比對目標地址本身，以及往上游 max_hops 階內的資金來源是否在通報清單上。"""
    data = watchlist if watchlist is not None else load_watchlist()
    listed = {e["address"]: e for e in data["entries"]}
    distances: dict[Any, int] = {}
    paths: dict[Any, list[Any]] = {}
    if target in g:
        paths = nx.single_source_shortest_path(g.reverse(copy=False), target, cutoff=max_hops)
        distances = {node: len(path) - 1 for node, path in paths.items()}
    elif str(target) in listed:
        distances = {target: 0}
        paths = {target: [target]}
    hits = [
        {
            **listed[str(node)],
            "distance": dist,
            # 路徑由上游往目標排列，與證據鏈相同方向
            "path": [str(n) for n in reversed(paths[node])],
        }
        for node, dist in sorted(distances.items(), key=lambda item: (item[1], str(item[0])))
        if str(node) in listed
    ]
    target_hit = any(h["distance"] == 0 for h in hits)
    if target_hit:
        summary_zh = "出金目標地址本身在警方通報清單上，應持續監控，請法遵人員確認。"
        summary_en = (
            "The destination itself is on the police-reported list; it should be monitored "
            "continuously and checked by a compliance officer."
        )
    elif hits:
        nearest = hits[0]
        summary_zh = (
            f"上游 {nearest['distance']} 階的 {nearest['address']} 在警方通報清單上"
            f"（共 {len(hits)} 個命中）；目標地址本身不在清單上。"
        )
        summary_en = (
            f"{nearest['address']}, {nearest['distance']} hop(s) upstream, is on the "
            f"police-reported list ({len(hits)} match(es)); the destination itself is not."
        )
    else:
        summary_zh = f"目標地址與上游 {max_hops} 階內都沒有命中警方通報清單。"
        summary_en = (
            f"Neither the destination nor anything within {max_hops} hops upstream is listed."
        )
    return {
        "target_hit": target_hit,
        "hits": hits,
        "max_hops": max_hops,
        "list_size": len(listed),
        "summary_zh": summary_zh,
        "summary_en": summary_en,
        "note_zh": data["note_zh"],
        "note_en": data["note_en"],
        "law_zh": LAW_ZH,
        "law_en": LAW_EN,
        "law_url": LAW_URL,
        "status_zh": STATUS_ZH,
        "status_en": STATUS_EN,
    }
