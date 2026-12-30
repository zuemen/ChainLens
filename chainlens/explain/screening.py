"""出金審查引擎：資金關聯追溯 ＋ 風險融合決策 ＋ 可疑交易申報（STR）草稿。

對應提案書第一章招牌情境：用戶申請提領 USDT 至外部地址，平台於數秒內
回傳該地址與已知詐騙集資節點之 k 階資金關聯與風險分數，供交易所
即時暫緩出金並產出調查報告。

核心差異：目標地址即使**本身未命中任何圖樣、亦不在黑名單**，只要上游
k 階內存在圖樣命中節點（集資、集散、剝洋蔥），風險即沿資金路徑衰減傳導
（decay^(距離-1)），再與節點自身結構分數以 noisy-or 融合——
「由手法找地址」的主動防禦，補足黑名單之被動比對。
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

import networkx as nx

from chainlens.compliance.travel_rule import TravelRuleInfo, check_travel_rule
from chainlens.explain.evidence import PipelineResult, generate_evidence, run_pipeline
from chainlens.models.structural import StructuralModel, default_model, node_features
from chainlens.sna.motifs import FATF_RED_FLAGS, MotifHit

DEFAULT_MAX_HOPS = 4  # 關聯追溯之最大階數
DEFAULT_DECAY = 0.6  # 每增加一階，風險傳導衰減係數
BLOCK_THRESHOLD = 0.7  # ≥ 此分數 → 暫緩出金並人工審查
REVIEW_THRESHOLD = 0.4  # ≥ 此分數 → 加強審查（EDD）
# GNN 模型（第二引擎）判定 ≥ 此機率、而規則引擎放行時，升為加強審查。
# 模型不能單獨暫緩出金：暫緩必須有可稽核的證據鏈與 STR 草稿，模型只負責「把人叫來看」。
MODEL_ESCALATE_THRESHOLD = 0.7

# 金額權重：同一個地址，1 USDT 和 50 萬 USDT 不該同分。
# 設計三原則——只放大既有的結構風險（乾淨地址金額再大也不會因此升級，被害人不連坐）、
# 只加不減（小額不會把分數降下來）、有上限（最多放大 AMOUNT_MAX_UPLIFT）。
# 金額以 log10 縮放：AMOUNT_FLOOR_USDT 以下不加權，AMOUNT_CAP_USDT 以上不再增加。
AMOUNT_FLOOR_USDT = 1_000.0
AMOUNT_CAP_USDT = 1_000_000.0
AMOUNT_MAX_UPLIFT = 0.15

_DECISION_ZH = {"block": "暫緩出金並啟動人工審查", "review": "加強審查（EDD）", "pass": "予以放行"}
_MODEL_LEVEL_ZH = {"high": "高", "medium": "中", "low": "低"}
# 英文版：前端切換語言時讀 *_en 欄位；中文欄位保持不變
_DECISION_EN = {
    "block": "Hold withdrawal and start manual review",
    "review": "Enhanced due diligence (EDD)",
    "pass": "Release",
}
_MODEL_LEVEL_EN = {"high": "high", "medium": "medium", "low": "low"}

# STR 草稿標示：這份文字是輔助審閱的草稿，不是法務部調查局所定的申報格式。
STR_DRAFT_NOTICE_ZH = "※ 草稿，非官方申報格式；正式申報須依法務部調查局所定之申報格式。"
STR_DRAFT_NOTICE_EN = (
    "* DRAFT, not the official filing format; an actual report must use the format "
    "prescribed by the Investigation Bureau, Ministry of Justice (MJIB)."
)
# 申報期限出處：全國法規資料庫 pcode=G0380268（115 年 10 月 20 日修正），第 12 條第 2 項第 2 款
# 原句：「並於專責人員核定後立即向法務部調查局申報，核定後之申報期限不得逾二個營業日。」
STR_DEADLINE_ZH = (
    "申報期限：依《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 12 條第 2 項第 2 款，"
    "專責人員核定後立即申報，核定後之申報期限不得逾二個營業日。"
)
STR_DEADLINE_EN = (
    "Deadline: under Article 12, paragraph 2, subparagraph 2 of the Regulations Governing "
    "Anti-Money Laundering and Countering the Financing of Terrorism for Enterprises or Persons "
    "Providing Virtual Asset Services, file immediately after the designated officer approves, "
    "and within 2 business days following such approval."
)

_MOTIF_ZH = {
    "fan_in": "集資扇入",
    "fan_out": "快速分散",
    "gather_scatter": "集散（smurfing）",
    "peeling_chain": "剝洋蔥鏈",
}
_MOTIF_EN = {
    "fan_in": "fan-in collection",
    "fan_out": "rapid fan-out",
    "gather_scatter": "gather-scatter (smurfing)",
    "peeling_chain": "peeling chain",
}


@dataclass
class Association:
    """目標地址與單一風險節點之資金關聯。"""

    risky_node: Any
    distance: int  # 資金路徑階數（邊數）
    path: list[Any] = field(default_factory=list)  # 風險節點 → 目標之資金流路徑
    motifs: list[str] = field(default_factory=list)  # 該風險節點命中之圖樣
    # True：風險節點為圖樣中心（集資主錢包等）；False：僅為圖樣下游執行層（車手、剝洋蔥中繼），
    # 其風險繼承自上游中心，傳導時多衰減一階，避免「直接收到車手轉帳」即判滿分
    via_center: bool = True

    @property
    def effective_distance(self) -> int:
        return self.distance if self.via_center else self.distance + 1


def find_risky_associations(
    g: nx.DiGraph,
    target: Any,
    motif_hits: list[MotifHit],
    max_hops: int = DEFAULT_MAX_HOPS,
) -> list[Association]:
    """沿資金流向（有向路徑）追溯：哪些圖樣命中節點的資金於 max_hops 階內流抵 target。

    以 target 於反向圖上做單源 BFS（O(V+E)），一次取得所有上游節點距離，
    再對每個命中節點回溯最短路徑。回傳依距離排序。
    """
    center_motifs: dict[Any, list[str]] = {}
    centers = {hit.center for hit in motif_hits}
    for hit in motif_hits:
        for member in hit.risky_nodes or [hit.center]:
            center_motifs.setdefault(member, []).append(hit.motif)
    if not center_motifs or target not in g:
        return []

    reverse = g.reverse(copy=False)
    lengths = nx.single_source_shortest_path_length(reverse, target, cutoff=max_hops)
    associations = [
        Association(
            risky_node=node,
            distance=dist,
            path=list(reversed(nx.shortest_path(reverse, target, node))),
            motifs=sorted(set(center_motifs[node])),
            via_center=node in centers,
        )
        for node, dist in lengths.items()
        if node in center_motifs and dist > 0
    ]
    # 依風險貢獻排序；同貢獻時圖樣中心優先（其路徑涵蓋執行層，敘事較完整）
    return sorted(
        associations,
        key=lambda a: (a.effective_distance, not a.via_center, a.distance, str(a.risky_node)),
    )


def association_score(associations: list[Association], decay: float = DEFAULT_DECAY) -> float:
    """關聯風險分數 = max(decay^(有效距離-1))；與圖樣中心一階關聯 = 1.0，隨距離幾何衰減。

    有效距離：圖樣中心取實際階數；下游執行層（非中心）多計一階。
    """
    if not associations:
        return 0.0
    return max(decay ** (a.effective_distance - 1) for a in associations)


def amount_factor(amount_usdt: float) -> float:
    """申請金額的對數縮放係數，0（≤ 下限）到 1（≥ 上限）。"""
    if amount_usdt <= AMOUNT_FLOOR_USDT:
        return 0.0
    span = math.log10(AMOUNT_CAP_USDT / AMOUNT_FLOOR_USDT)
    return min(1.0, math.log10(amount_usdt / AMOUNT_FLOOR_USDT) / span)


def apply_amount_weight(structural: float, amount_usdt: float) -> float:
    """把結構分數依金額放大：structural × (1 + 上限 × 係數)，最高 1.0。

    只加不減、有上限，且與結構分數成正比：結構分數 0 的地址金額再大也是 0。
    """
    uplift = AMOUNT_MAX_UPLIFT * amount_factor(amount_usdt) * structural
    return min(1.0, structural + uplift)


def _format_ts(ts: float | None) -> str:
    if ts is None:
        return "—"
    return datetime.fromtimestamp(int(ts), tz=UTC).strftime("%Y-%m-%d %H:%M UTC")


def _path_zh(g: nx.DiGraph, path: list[Any], en: bool = False) -> str:
    """把資金路徑轉為「A →(金額/時間) B」敘述；en=True 時輸出英文版。"""
    parts: list[str] = [str(path[0])]
    for u, v in zip(path, path[1:]):
        d = g[u][v]
        amount = d.get("amount")
        unknown = "amount unknown" if en else "金額不明"
        amount_str = f"{amount:,.0f} USDT" if amount is not None else unknown
        if en:
            parts.append(f" → ({amount_str}, {_format_ts(d.get('timestamp'))}) {v}")
        else:
            parts.append(f" →（{amount_str}，{_format_ts(d.get('timestamp'))}）{v}")
    return "".join(parts)


def _model_level(score: float) -> str:
    return "high" if score >= BLOCK_THRESHOLD else "medium" if score >= REVIEW_THRESHOLD else "low"


def _expm1(v: float) -> float:
    return math.expm1(float(v))


def model_opinion(g: nx.DiGraph, target: Any, model: StructuralModel) -> dict[str, Any]:
    """GNN 模型對目標地址的判定，附上它看到的結構事實（輸入特徵的白話，不是模型內部權重）。"""
    scores = model.predict(g)
    score = float(scores.get(target, 0.0))
    nodes, raw = node_features(g)
    row = raw[nodes.index(target)]
    in_deg, out_deg = int(round(_expm1(row[0]))), int(round(_expm1(row[1])))
    forward = float(row[4])
    dwell = _expm1(row[5])
    facts: list[str] = [f"收款來源 {in_deg} 個、付款對象 {out_deg} 個"]
    facts_en: list[str] = [f"{in_deg} incoming sources, {out_deg} outgoing counterparties"]
    if in_deg and out_deg:
        if dwell < 3_600:
            facts.append(f"資金停留約 {max(1, int(dwell // 60))} 分鐘")
            facts_en.append(f"funds held for about {max(1, int(dwell // 60))} min")
        elif dwell < 86_400:
            facts.append(f"資金停留約 {dwell / 3_600:.1f} 小時")
            facts_en.append(f"funds held for about {dwell / 3_600:.1f} h")
        else:
            facts.append(f"資金停留約 {dwell / 86_400:.0f} 天")
            facts_en.append(f"funds held for about {dwell / 86_400:.0f} days")
        intact = "（近乎原封不動轉出）" if 0.45 <= forward <= 0.55 else ""
        intact_en = " (passed on almost untouched)" if 0.45 <= forward <= 0.55 else ""
        facts.append(f"轉出占進出總額 {forward:.0%}{intact}")
        facts_en.append(f"outflow is {forward:.0%} of total volume{intact_en}")
    if row[12] >= 1.0:
        facts.append("為已標註之合法實體")
        facts_en.append("a labelled legitimate entity")
    level = _model_level(score)
    return {
        "score": round(score, 4),
        "level": level,
        "facts_zh": facts,
        "narrative_zh": (
            f"圖神經網路模型（GNN，GraphSAGE）判定為洗錢基礎設施的機率 {score:.2f}"
            f"（{_MODEL_LEVEL_ZH[level]}）；模型看到的結構："
            + "、".join(facts)
            + "，並參考上下游兩階地址的同類特徵。"
        ),
        "facts_en": facts_en,
        "narrative_en": (
            f"The graph neural network (GNN, GraphSAGE) puts the probability that this address is "
            f"money-laundering infrastructure at {score:.2f} ({_MODEL_LEVEL_EN[level]}). "
            "Structure the model sees: "
            + "; ".join(facts_en)
            + ", plus the same features of addresses up to two hops upstream and downstream."
        ),
    }


def generate_str_draft(
    target: Any,
    amount_usdt: float,
    decision: str,
    combined_score: float,
    evidence: dict[str, Any],
    associations: list[Association],
    g: nx.DiGraph,
    request_id: str | None = None,
    model: dict[str, Any] | None = None,
    en: bool = False,
    structural_score: float | None = None,
) -> str:
    """產生可疑交易申報（STR）草稿——提案書三大模組之「可疑交易報告輔助」。

    輸出依「交易概要／可疑事由／資金關聯證據鏈／建議處置」結構化，
    每項判定均對應可稽核之結構證據，非黑箱分數。en=True 時輸出英文版。
    structural_score 給了且與綜合分數不同時，註明金額加權前的結構分數。
    """
    weighted = structural_score is not None and round(structural_score, 2) != round(
        combined_score, 2
    )
    # 本案出現過的圖樣（列出的關聯節點＋目標自身命中），逐一印出對應的 FATF 紅旗指標
    motifs = {m for a in associations[:5] for m in a.motifs}
    motifs |= {h["motif"] for h in evidence.get("motif_hits", [])}
    if en:
        en_lines: list[str] = [
            "[DRAFT SUSPICIOUS TRANSACTION REPORT] (generated by ChainLens for compliance review)",
            STR_DRAFT_NOTICE_EN,
            "",
            "1. Transaction summary",
            f"   Case ID: {request_id or '(to be filled)'}",
            "   Type: virtual-asset withdrawal (TRC-20 USDT)",
            f"   Destination address: {target}",
            f"   Requested amount: {amount_usdt:,.0f} USDT",
            f"   System assessment: combined risk score {combined_score:.2f}"
            + (
                f" (structure {structural_score:.2f} plus amount weighting)"
                if weighted
                else ""
            )
            + f"; recommended action: {_DECISION_EN[decision]}.",
            "",
            "2. Grounds for suspicion",
        ]
        if associations:
            nearest = associations[0]
            motifs_en = ", ".join(_MOTIF_EN.get(m, m) for m in nearest.motifs)
            en_lines.append(
                f"   The destination is {nearest.distance} hop(s) downstream of "
                f"{nearest.risky_node}, "
                f"which matches the {motifs_en} pattern(s). The address itself is not blacklisted, "
                "but its upstream funds follow the collect-layer-integrate laundering path "
                "typical of fake-investment fraud."
            )
        else:
            en_lines.append(
                "   The destination's own structural metrics are anomalous (see below)."
            )
        en_lines += ["", "3. Fund-flow evidence chain"]
        if associations:
            for i, assoc in enumerate(associations[:5], start=1):
                motifs_en = ", ".join(_MOTIF_EN.get(m, m) for m in assoc.motifs)
                en_lines.append(
                    f"   ({i}) Risk node {assoc.risky_node} ({motifs_en}, {assoc.distance} hop(s))"
                )
                en_lines.append(f"       Path: {_path_zh(g, assoc.path, en=True)}")
        else:
            en_lines.append("   (no upstream link to a pattern-matched node)")
        if motifs:
            en_lines.append(
                "   FATF virtual-asset red flag indicators (Sept 2020), for reference only — "
                "a match does not by itself mean wrongdoing:"
            )
            en_lines += [
                f"       {_MOTIF_EN[m]}: {FATF_RED_FLAGS[m][1]}" for m in _MOTIF_EN if m in motifs
            ]
        en_lines += [
            "",
            "4. Structural evidence on the destination",
            f"   {evidence.get('narrative_en', '')}",
        ]
        if model is not None:
            en_lines.append(
                f"   GNN model opinion (second engine, advisory only): {model['narrative_en']}"
            )
        en_lines += [
            "",
            "5. Recommended action",
            f"   {_DECISION_EN[decision]}. If confirmed on manual review, file a suspicious "
            "transaction report under applicable AML/CFT law,",
            "   and retain this report and a snapshot of the graph for the record.",
            f"   {STR_DEADLINE_EN}",
        ]
        return "\n".join(en_lines)
    lines: list[str] = [
        "【可疑交易申報草稿】（由鏈鏡 ChainLens 自動產生，供法遵人員審閱修訂）",
        STR_DRAFT_NOTICE_ZH,
        "",
        "一、交易概要",
        f"　　案件編號：{request_id or '（待填）'}",
        "　　交易類型：虛擬資產出金（TRC-20 USDT）",
        f"　　出金目標地址：{target}",
        f"　　申請金額：{amount_usdt:,.0f} USDT",
        f"　　系統判定：綜合風險分數 {combined_score:.2f}"
        + (f"（結構 {structural_score:.2f} 加上金額權重）" if weighted else "")
        + f"，建議{_DECISION_ZH[decision]}。",
        "",
        "二、可疑事由",
    ]
    if associations:
        nearest = associations[0]
        motifs_zh = "、".join(_MOTIF_ZH.get(m, m) for m in nearest.motifs)
        lines.append(
            f"　　目標地址與命中「{motifs_zh}」圖樣之節點 {nearest.risky_node} "
            f"存在 {nearest.distance} 階資金關聯；該地址本身未見於黑名單，"
            "惟其上游資金結構符合假投資詐騙「集資—分層—整合」洗錢路徑特徵。"
        )
    else:
        lines.append("　　目標地址自身結構指標異常（詳見結構證據）。")
    lines += [
        "",
        "三、資金關聯證據鏈",
    ]
    if associations:
        for i, assoc in enumerate(associations[:5], start=1):
            motifs_zh = "、".join(_MOTIF_ZH.get(m, m) for m in assoc.motifs)
            lines.append(
                f"　　({i}) 風險節點 {assoc.risky_node}（{motifs_zh}，{assoc.distance} 階）"
            )
            lines.append(f"　　　　路徑：{_path_zh(g, assoc.path)}")
    else:
        lines.append("　　（無圖樣命中節點之上游關聯）")
    if motifs:
        lines.append("　　參考 FATF 虛擬資產紅旗指標（2020 年 9 月；對到指標不等於犯罪）：")
        lines += [
            f"　　　　{_MOTIF_ZH[m]}：{FATF_RED_FLAGS[m][0]}" for m in _MOTIF_ZH if m in motifs
        ]
    lines += [
        "",
        "四、目標地址結構證據",
        f"　　{evidence['narrative_zh']}",
    ]
    if model is not None:
        lines.append(f"　　GNN 模型意見（第二引擎，僅供參考）：{model['narrative_zh']}")
    lines += [
        "",
        "五、建議處置",
        f"　　{_DECISION_ZH[decision]}；如經人工審查確認，依洗錢防制法及相關法令",
        "　　辦理疑似洗錢或資恐交易申報（STR），並建議由法遵人員留存本報告與圖譜快照備查。",
        f"　　{STR_DEADLINE_ZH}",
    ]
    return "\n".join(lines)


def screen_withdrawal(
    g: nx.DiGraph,
    target: Any,
    amount_usdt: float,
    request_id: str | None = None,
    max_hops: int = DEFAULT_MAX_HOPS,
    decay: float = DEFAULT_DECAY,
    pipeline: PipelineResult | None = None,
    model: StructuralModel | None = None,
    use_model: bool = True,
    travel_rule: TravelRuleInfo | None = None,
) -> dict[str, Any]:
    """出金審查主流程：SNA 管線 → 目標證據 → 關聯追溯 → noisy-or 融合 → 決策＋STR。

    structural = 1 − (1 − 自身結構分數) × (1 − 關聯分數)：
    兩訊號互補——自身乾淨但上游髒（本劇本主角）或自身即為樞紐，皆可攔截。
    combined = apply_amount_weight(structural, 金額)：依申請金額對數放大，只加不減、
    最多 +15%，且與結構分數成正比（乾淨地址不會因金額大而升級）。

    target 不在圖中（全新地址、鏈上無交易紀錄：正常出金常見，被騙款項也常見）時，
    回傳 insufficient_data 並交人工確認，不拋錯、也不放行（查無紀錄不等於安全）。

    pipeline 傳入已算好的 run_pipeline 結果時直接重用，供同一張圖上還要
    產生圖譜 JSON 的呼叫端（API /screen）避免重算。

    雙引擎：規則引擎給出 rule_decision；GNN 模型（model，預設載入已匯出權重）
    判定 ≥ MODEL_ESCALATE_THRESHOLD 且規則放行時，升為加強審查（model_escalated=True）。
    use_model=False 時完全不諮詢模型（單引擎對照用）。

    travel_rule 給了時另做旅行規則欄位核對（chainlens.compliance.travel_rule）：
    缺任何必要欄位就把處置改為暫緩（不得執行移轉），與風險分數無關、分數不變；
    STR 草稿仍只依風險判定產生，欄位缺漏本身不是可疑交易。
    """
    tr_result = check_travel_rule(travel_rule, amount_usdt) if travel_rule is not None else None
    if target not in g:
        result = {
            "target": str(target),
            "amount_usdt": amount_usdt,
            "risk_score": 0.0,
            "structural_score": 0.0,
            "amount_factor": round(amount_factor(amount_usdt), 4),
            "amount_uplift": 0.0,
            "self_score": 0.0,
            "association_score": 0.0,
            "decision": "review",
            "decision_zh": "資料不足，不能據此放行——請人工確認",
            "decision_en": "Insufficient data — do not release on this result; review manually",
            "insufficient_data": True,
            "narrative_zh": (
                f"出金目標地址 {target}（申請金額 {amount_usdt:,.0f} USDT）"
                "鏈上查無交易紀錄（全新地址或無 USDT 歷史），無結構證據可供評估，"
                "查無紀錄不等於安全：被騙款項也常轉往全新地址。"
                "請人工確認開戶天數、入金後多久提領，以及是否有其他客戶轉到同一地址。"
            ),
            "narrative_en": (
                f"Destination {target} (requested {amount_usdt:,.0f} USDT) has no on-chain "
                "history (a fresh address or no USDT activity), so there is no structural evidence "
                "to assess. No history does not mean safe. Review manually: account age, time "
                "between deposit and withdrawal, and whether other customers used the same address."
            ),
            "associations": [],
            "evidence": None,
            "str_draft_zh": None,
            "str_draft_en": None,
            "rule_decision": "review",
            "model": None,
            "model_escalated": False,
        }
        return _apply_travel_rule(result, tr_result)
    sna_df, partition, risk_ratios, motif_hits = (
        pipeline if pipeline is not None else run_pipeline(g)
    )
    evidence = generate_evidence(target, g, sna_df, partition, risk_ratios, motif_hits)
    associations = find_risky_associations(g, target, motif_hits, max_hops=max_hops)

    assoc = association_score(associations, decay=decay)
    structural = 1.0 - (1.0 - evidence["score"]) * (1.0 - assoc)
    combined = apply_amount_weight(structural, amount_usdt)
    rule_decision = "block" if combined >= BLOCK_THRESHOLD else (
        "review" if combined >= REVIEW_THRESHOLD else "pass"
    )

    opinion: dict[str, Any] | None = None
    if use_model:
        active = model if model is not None else default_model()
        if active is not None:
            opinion = model_opinion(g, target, active)
    escalated = (
        opinion is not None
        and rule_decision == "pass"
        and opinion["score"] >= MODEL_ESCALATE_THRESHOLD
    )
    decision = "review" if escalated else rule_decision
    decision_zh = _DECISION_ZH[decision] + ("——由 GNN 模型加註" if escalated else "")
    decision_en = _DECISION_EN[decision] + (" — flagged by the GNN model" if escalated else "")

    narrative: list[str] = [
        f"出金目標地址 {target}（申請金額 {amount_usdt:,.0f} USDT）"
        f"綜合風險分數 {combined:.2f}（結構 {structural:.2f}，"
        f"金額加權 +{combined - structural:.2f}），規則引擎建議{_DECISION_ZH[rule_decision]}。"
    ]
    narrative_en: list[str] = [
        f"Destination {target} (requested {amount_usdt:,.0f} USDT) has a combined risk score of "
        f"{combined:.2f} (structure {structural:.2f}, "
        f"amount weighting +{combined - structural:.2f}); "
        f"the rule engine recommends: {_DECISION_EN[rule_decision]}."
    ]
    if escalated:
        narrative.append(
            f"GNN 模型判定 {opinion['score']:.2f}（高）：沒有規則圖樣命中，但結構與洗錢中繼一致，"
            f"升為{_DECISION_ZH['review']}，由法遵人員決定。"
        )
        narrative_en.append(
            f" The GNN model scores it {opinion['score']:.2f} (high): no rule pattern matches, "
            "but the structure is consistent with a laundering relay, so it is raised to "
            f"{_DECISION_EN['review']} for a compliance officer to decide."
        )
    if associations:
        nearest = associations[0]
        motifs_zh = "、".join(_MOTIF_ZH.get(m, m) for m in nearest.motifs)
        motifs_en = ", ".join(_MOTIF_EN.get(m, m) for m in nearest.motifs)
        narrative.append(
            f"該地址與命中「{motifs_zh}」圖樣之節點 {nearest.risky_node} "
            f"存在 {nearest.distance} 階資金關聯（關聯分數 {assoc:.2f}）。"
        )
        narrative_en.append(
            f" It is {nearest.distance} hop(s) downstream of {nearest.risky_node}, which matches "
            f"the {motifs_en} pattern(s) (association score {assoc:.2f})."
        )
        if evidence["score"] < REVIEW_THRESHOLD:
            narrative.append("注意：該地址自身結構未見異常且不在黑名單，僅憑名單比對將漏放此筆出金。")
            narrative_en.append(
                " Note: the address itself looks normal and is not blacklisted — a list check "
                "alone would have let this withdrawal through."
            )

    str_draft = (
        generate_str_draft(
            target,
            amount_usdt,
            decision,
            combined,
            evidence,
            associations,
            g,
            request_id,
            model=opinion,
            structural_score=structural,
        )
        if decision != "pass"
        else None
    )
    str_draft_en = (
        generate_str_draft(
            target,
            amount_usdt,
            decision,
            combined,
            evidence,
            associations,
            g,
            request_id,
            model=opinion,
            en=True,
            structural_score=structural,
        )
        if decision != "pass"
        else None
    )

    result = {
        "target": str(target),
        "amount_usdt": amount_usdt,
        "risk_score": round(combined, 4),
        "structural_score": round(structural, 4),
        "amount_factor": round(amount_factor(amount_usdt), 4),
        "amount_uplift": round(combined - structural, 4),
        "self_score": evidence["score"],
        "association_score": round(assoc, 4),
        "decision": decision,
        "decision_zh": decision_zh,
        "decision_en": decision_en,
        "rule_decision": rule_decision,
        "model": opinion,
        "model_escalated": escalated,
        "narrative_zh": "".join(narrative),
        "narrative_en": "".join(narrative_en),
        "associations": [asdict(a) for a in associations],
        "evidence": evidence,
        "str_draft_zh": str_draft,
        "str_draft_en": str_draft_en,
    }
    return _apply_travel_rule(result, tr_result)


def _apply_travel_rule(result: dict[str, Any], tr: dict[str, Any] | None) -> dict[str, Any]:
    """把旅行規則核對結果併入審查結果：缺漏時處置改為暫緩，分數與 STR 草稿不動。"""
    result["travel_rule"] = tr
    result["travel_rule_blocked"] = bool(tr and tr["blocked"])
    if not result["travel_rule_blocked"]:
        return result
    result["decision"] = "block"
    result["decision_zh"] = "暫緩出金：旅行規則必要資訊缺漏"
    result["decision_en"] = "Hold withdrawal: travel-rule information missing"
    result["narrative_zh"] += tr["reason_zh"]
    result["narrative_en"] += " " + tr["reason_en"]
    return result
