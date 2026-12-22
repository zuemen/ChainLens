"""POST /lookup：訪客貼任意真實地址 → 事實比對＋（TRON）金流圖與結構訊號。

結果分兩層，措辭刻意分開：
1. 事實：OFAC SDN 名單快照、穩定幣發行商凍結狀態（鏈上即時讀取），每項附來源與日期。
2. 模型訊號：只支援 TRON USDT。TronGrid 即時抓該地址與最多 8 個對手方的 USDT 進出轉帳，
   跑規則引擎與 GNN 結構模型。
   另附行為相似度（以公開凍結標註訓練，實測數字見 README）。
   這是研究原型，不是對該地址的指控；不產生「暫緩／放行」處置。
真實地址一律不用「洗錢」「詐騙」等字眼下結論（劇本情境的 /screen 不受影響）。

防濫用：每 IP 限速（main.py）、結果快取、同時進行的即時查詢數上限、抓圖時限
（Vercel 函式 60 秒上限內，抓不完回部分結果並標示）。
"""

from __future__ import annotations

import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx
import numpy as np

from chainlens.api.serialize import graph_to_json
from chainlens.data import facts, tron
from chainlens.explain.evidence import generate_evidence, run_pipeline
from chainlens.explain.screening import (
    _MOTIF_EN,
    _MOTIF_ZH,
    association_score,
    find_risky_associations,
    model_opinion,
)
from chainlens.models.structural import WEIGHTS_PATH, default_model

# 抓圖時限：TronGrid 匿名模式每次請求另延遲 0.5 秒；28 秒後停止抓第 2 階（單次請求最長 15 秒），
# 留時間跑分析，整體落在 Vercel 函式 60 秒上限內
GRAPH_BUDGET_SECONDS = float(os.getenv("CHAINLENS_LOOKUP_GRAPH_BUDGET", "28"))
CACHE_TTL_SECONDS = float(os.getenv("CHAINLENS_LOOKUP_CACHE_TTL", "600"))
CACHE_MAX = 256
MAX_CONCURRENT = int(os.getenv("CHAINLENS_LOOKUP_MAX_CONCURRENT", "4"))

_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_cache_lock = threading.Lock()
_slots = threading.BoundedSemaphore(MAX_CONCURRENT)

# 行為模型：邏輯迴歸，用公開的真實凍結標註訓練（來源與實測數字在權重檔 meta）。
# 交易太頻繁的地址（最近 200 筆已滿）看到的只是片段，實測誤報高，一律不給分數。
BEHAVIOUR = json.loads(
    WEIGHTS_PATH.with_name("behaviour_freeze.json").read_text(encoding="utf-8")
)

MODEL_CAVEAT_ZH = (
    "以下是研究訊號，不是對這個地址的指控。2026-12-22 用 107 個後來被 Tether 凍結的地址與 "
    "107 個一般收款地址實測：規則引擎總分分不出兩者（AUC 0.37，0.5 等於丟銅板），"
    "一般地址反而較常得高分；GNN 是 0.59。這兩個分數只用來看結構，不能拿來判斷好壞。"
    "行為相似度另以公開凍結資料訓練，在 116 個低頻地址上 AUC 0.90，但只看單筆最大金額也有 0.86，"
    "還不能證明模型比較好；0.8 以上時，一般地址約 7 個有 1 個也會這樣。兩組樣本不同，不能直接互比；"
    "被凍結也不代表做了壞事。"
)
MODEL_CAVEAT_EN = (
    "These are research signals, not an accusation against this address. On 2026-12-22 we tested "
    "107 addresses later frozen by Tether against 107 ordinary recipients: the rule-engine score "
    "could not separate them (AUC 0.37, where 0.5 is a coin flip) and ordinary addresses scored "
    "higher more often; the GNN reached 0.59. Use both scores to inspect structure only. "
    "Behaviour similarity is trained on public freeze labels and reached AUC 0.90 on 116 "
    "low-activity addresses, but largest single transfer alone reaches 0.86, so the model is not "
    "proven better; at 0.8 or above, about 1 in 7 ordinary addresses also score this high. The two "
    "samples differ, so these numbers are not directly comparable. Being frozen does not prove "
    "wrongdoing."
)
DECISION_NOTE_ZH = "實際處置由法遵人員決定。"
DECISION_NOTE_EN = "Any actual decision is made by a compliance officer."
NO_GRAPH_EVM_ZH = "金流圖目前只支援 TRON USDT（TRC-20）；以太坊地址目前只做名單與凍結比對。"
NO_GRAPH_EVM_EN = (
    "The flow graph supports TRON USDT (TRC-20) only; Ethereum addresses currently get list "
    "and freeze checks only."
)
TRANSFER_NOTE_ZH = (
    "金流圖包含這個地址與它最多 8 個對手方的 USDT 進出轉帳"
    "（每個地址只抓最近 200 筆已確認轉帳）。"
)
TRANSFER_NOTE_EN = (
    "The graph covers USDT transfers in and out of this address and up to 8 of its "
    "counterparties (the latest 200 confirmed transfers per address)."
)

# 真實地址的敘事不得出現結論性字眼：把引擎沿用自劇本的用語換成中性說法
_NEUTRAL = (
    ("命中詐騙圖樣", "符合結構圖樣"),
    ("自身結構風險評分", "自身結構分數"),
    ("高風險", "高"),
    ("中風險", "中"),
    ("低風險", "低"),
    ("洗錢", ""),
    ("詐騙", ""),
)


_NEUTRAL_EN = (
    ("structural risk score", "structural score"),
    ("Fraud patterns matched", "Structural patterns matched"),
    ("high risk", "high"),
    ("medium risk", "medium"),
    ("low risk", "low"),
    ("money-laundering ", ""),
    ("laundering ", ""),
    ("fraud ", ""),
)


def neutral_zh(text: str) -> str:
    for old, new in _NEUTRAL:
        text = text.replace(old, new)
    return text


def neutral_en(text: str) -> str:
    for old, new in _NEUTRAL_EN:
        text = text.replace(old, new)
    return text


def _partial_text(g: Any) -> tuple[str | None, str | None]:
    """部分結果的原因照實寫：TronGrid 限流、讀取錯誤或時限到，各自分開說。"""
    if not g.graph.get("partial"):
        return None, None
    fetched, total = g.graph.get("neighbors_fetched"), g.graph.get("neighbors_total")
    skipped = g.graph.get("skipped") or {}
    zh: list[str] = []
    en: list[str] = []
    if skipped.get("rate_limited"):
        n = skipped["rate_limited"]
        zh.append(f"{n} 個被 TronGrid 限流（HTTP 429，退避重試一次後仍被拒）")
        en.append(f"{n} rate-limited by TronGrid (HTTP 429, still refused after one backoff retry)")
    if skipped.get("error"):
        n = skipped["error"]
        zh.append(f"{n} 個讀取失敗")
        en.append(f"{n} failed to load")
    if skipped.get("deadline"):
        n = skipped["deadline"]
        zh.append(f"{n} 個因查詢時限（{GRAPH_BUDGET_SECONDS:.0f} 秒）到了沒有抓")
        en.append(f"{n} skipped because the {GRAPH_BUDGET_SECONDS:.0f}-second time limit ran out")
    why_zh = "；".join(zh) or "部分對手方沒有抓到"
    why_en = "; ".join(en) or "some counterparties were not fetched"
    return (
        f"只抓到 {fetched}／{total} 個對手方的轉帳（{why_zh}），金流圖不完整，分數僅供參考。",
        f"Transfers were fetched for only {fetched} of {total} counterparties ({why_en}); "
        "the graph is incomplete and the scores are indicative only.",
    )


class LookupBusy(Exception):
    """同時進行的即時查詢已達上限。"""


def _cache_get(key: str) -> dict[str, Any] | None:
    with _cache_lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < CACHE_TTL_SECONDS:
            return hit[1]
        if hit:
            del _cache[key]
    return None


def _cache_put(key: str, value: dict[str, Any]) -> None:
    with _cache_lock:
        if len(_cache) >= CACHE_MAX:
            oldest = min(_cache, key=lambda k: _cache[k][0])
            del _cache[oldest]
        _cache[key] = (time.time(), value)


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _model_section(address: str, deadline: float) -> dict[str, Any]:
    """TRON：抓該地址與最多 8 個對手方的轉帳 → 規則引擎＋GNN 結構訊號＋金流圖 JSON。"""
    try:
        g = tron.fetch_two_hop_graph(
            address, api_key=os.getenv("TRONGRID_API_KEY"), deadline=deadline
        )
    except httpx.HTTPError as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status == 429:
            why_zh = "TronGrid 限流 HTTP 429，退避重試一次後仍被拒"
            why_en = "TronGrid rate limit, HTTP 429, still refused after one backoff retry"
        else:
            why_zh = why_en = f"HTTP {status}" if status else exc.__class__.__name__
        return {
            "available": False,
            "retryable": True,
            "reason_zh": (
                f"TronGrid 暫時抓不到這個地址的轉帳紀錄（{why_zh}）。"
                "名單與凍結事實仍有效；金流圖請稍後再試。"
            ),
            "reason_en": (
                f"TronGrid could not return this address's transfers right now ({why_en}). "
                "The list and freeze facts still stand; try the flow graph again later."
            ),
        }
    if address not in g:
        return {
            "available": False,
            "reason_zh": "這個地址在 TRON 上查無 USDT（TRC-20）轉帳紀錄，沒有金流可以分析。",
            "reason_en": (
                "This address has no USDT (TRC-20) transfers on TRON, "
                "so there is no flow to analyse."
            ),
        }

    sna_df, partition, risk_ratios, motif_hits = run_pipeline(g)
    evidences = {
        node: generate_evidence(node, g, sna_df, partition, risk_ratios, motif_hits)
        for node in g.nodes()
    }
    evidence = evidences[address]
    associations = find_risky_associations(g, address, motif_hits)
    assoc = association_score(associations)
    combined = 1.0 - (1.0 - evidence["score"]) * (1.0 - assoc)

    model = default_model()
    opinion = model_opinion(g, address, model) if model is not None else None

    # 行為相似度：只用這個地址自己的轉帳，特徵順序照權重檔的 features
    ins, outs = (
        [
            t
            for _, _, d in edges
            for t in d.get("transfers") or [(d.get("amount", 0.0), d.get("timestamp") or 0)]
        ]
        for edges in (g.in_edges(address, data=True), g.out_edges(address, data=True))
    )
    amounts = np.asarray([amount for amount, _ in ins + outs], dtype=float)
    behaviour: float | None = None
    stamps = [ts for _, ts in ins + outs]
    if amounts.size < BEHAVIOUR["meta"]["max_transfers"] and not g.graph.get("center_page_full"):
        raw = [
            sum(a for a, _ in ins),
            sum(a for a, _ in outs),
            len(ins),
            len(outs),
            g.in_degree(address),
            g.out_degree(address),
            amounts.mean(),
            amounts.max(),
            # 定義要和訓練資料一致：樣本標準差（n−1）、首筆到末筆的天數
            amounts.std(ddof=1) if amounts.size > 1 else 0.0,
            (max(stamps) - min(stamps)) / 86_400,
        ]
        x = (np.log1p(raw) - BEHAVIOUR["mean"]) / np.asarray(BEHAVIOUR["std"])
        behaviour = float(1.0 / (1.0 + np.exp(-(x @ BEHAVIOUR["coef"] + BEHAVIOUR["intercept"]))))

    signals: list[str] = []
    signals_en: list[str] = []
    if behaviour is None:
        signals.append("這個地址交易太頻繁，只看得到最近 200 筆，行為相似度不適用。")
        signals_en.append(
            "This address is too active: only its latest 200 transfers are visible, "
            "so behaviour similarity does not apply."
        )
    centered = [h for h in motif_hits if h.center == address]
    member_of = [
        h for h in motif_hits if h.center != address and address in (h.risky_nodes or [])
    ]
    if centered:
        motifs = sorted({h.motif for h in centered})
        names = "、".join(_MOTIF_ZH.get(m, m) for m in motifs)
        names_en = ", ".join(_MOTIF_EN.get(m, m) for m in motifs)
        signals.append(f"這個地址本身的轉帳結構符合「{names}」圖樣。")
        signals_en.append(f"This address's own transfers match the {names_en} pattern.")
    if member_of:
        hit = member_of[0]
        name = _MOTIF_ZH.get(hit.motif, hit.motif)
        name_en = _MOTIF_EN.get(hit.motif, hit.motif)
        signals.append(
            f"這個地址是 {hit.center}「{name}」圖樣的轉帳對象之一"
            "（圖樣的中心是對方，不是這個地址）。"
        )
        signals_en.append(
            f"This address is one of the counterparties in {hit.center}'s {name_en} pattern "
            "(the pattern is centred on that address, not this one)."
        )
    if associations:
        nearest = associations[0]
        names = "、".join(_MOTIF_ZH.get(m, m) for m in nearest.motifs)
        names_en = ", ".join(_MOTIF_EN.get(m, m) for m in nearest.motifs)
        signals.append(
            f"往上游 {nearest.distance} 階有地址（{nearest.risky_node}）符合「{names}」圖樣。"
        )
        hops = "hop" if nearest.distance == 1 else "hops"
        signals_en.append(
            f"An address {nearest.distance} {hops} upstream ({nearest.risky_node}) matches the "
            f"{names_en} pattern."
        )
    if not (centered or member_of or associations):
        signals.append("在抓到的轉帳裡，沒有地址符合規則引擎的結構圖樣。")
        signals_en.append("No address in the fetched transfers matches a rule-engine pattern.")

    payload = graph_to_json(g, evidences, sna_df, motif_centers={hit.center for hit in motif_hits})
    for node in payload["nodes"]:
        node["narrative_zh"] = neutral_zh(node["narrative_zh"])
        node["narrative_en"] = neutral_en(node.get("narrative_en", ""))
        node["role"] = "center" if node["id"] == address else "normal"
        node["role_zh"] = "查詢的地址" if node["id"] == address else "鏈上地址"
        node["role_en"] = "Queried address" if node["id"] == address else "On-chain address"

    partial = bool(g.graph.get("partial"))
    partial_zh, partial_en = _partial_text(g)
    return {
        "available": True,
        "rule_score": round(combined, 4),
        "self_score": evidence["score"],
        "association_score": round(assoc, 4),
        "gnn_score": opinion["score"] if opinion else None,
        "behaviour_score": None if behaviour is None else round(behaviour, 4),
        "gnn_facts_zh": opinion["facts_zh"] if opinion else [],
        "gnn_facts_en": opinion["facts_en"] if opinion else [],
        "signals_zh": signals,
        "signals_en": signals_en,
        "associations": [
            {
                "node": str(a.risky_node),
                "distance": a.distance,
                "motifs_zh": [_MOTIF_ZH.get(m, m) for m in a.motifs],
                "motifs_en": [_MOTIF_EN.get(m, m) for m in a.motifs],
                "path": [str(p) for p in a.path],
            }
            for a in associations[:3]
        ],
        "graph": payload,
        "highlight_path": [str(p) for p in associations[0].path] if associations else [],
        "partial": partial,
        "partial_zh": partial_zh,
        "partial_en": partial_en,
        "transfer_note_zh": TRANSFER_NOTE_ZH,
        "transfer_note_en": TRANSFER_NOTE_EN,
        "caveat_zh": MODEL_CAVEAT_ZH,
        "caveat_en": MODEL_CAVEAT_EN,
    }


def lookup(address: str) -> dict[str, Any]:
    """address 須已經過 facts.clean_address 與 detect_chain 驗證。"""
    chain = facts.detect_chain(address)
    key = address.lower() if chain == "evm" else address
    cached = _cache_get(key)
    if cached is not None:
        return {**cached, "cached": True}

    if not _slots.acquire(blocking=False):
        raise LookupBusy
    try:
        started = time.monotonic()
        deadline = started + GRAPH_BUDGET_SECONDS
        with ThreadPoolExecutor(max_workers=2) as pool:
            facts_future = pool.submit(facts.check_facts, address, chain)
            model_future = (
                pool.submit(_model_section, address, deadline) if chain == "tron" else None
            )
            fact_result = facts_future.result()
            model_result = (
                model_future.result()
                if model_future
                else {
                    "available": False,
                    "reason_zh": NO_GRAPH_EVM_ZH,
                    "reason_en": NO_GRAPH_EVM_EN,
                }
            )
        result = {
            "address": address,
            "chain": chain,
            "chain_zh": "TRON" if chain == "tron" else "Ethereum",
            "checked_at": facts._now(),
            "elapsed_seconds": round(time.monotonic() - started, 1),
            "facts": fact_result,
            "model": model_result,
            "decision_note_zh": DECISION_NOTE_ZH,
            "decision_note_en": DECISION_NOTE_EN,
            "cached": False,
        }
    finally:
        _slots.release()

    # 有讀取失敗或部分結果就不快取，讓下一次重試有機會拿到完整答案
    complete = all(f["blacklisted"] is not None for f in result["facts"]["freezes"]) and not (
        result["model"].get("partial") or result["model"].get("retryable")
    )
    if complete:
        _cache_put(key, result)
    return result
