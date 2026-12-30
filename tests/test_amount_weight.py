"""金額納入分數（2026-12-30）：只放大既有結構風險、只加不減、有上限，且八個情境的處置不變。"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from chainlens.api.main import app
from chainlens.data import scenario
from chainlens.explain.screening import (
    AMOUNT_CAP_USDT,
    AMOUNT_FLOOR_USDT,
    AMOUNT_MAX_UPLIFT,
    BLOCK_THRESHOLD,
    REVIEW_THRESHOLD,
    amount_factor,
    apply_amount_weight,
    screen_withdrawal,
)

client = TestClient(app)

# 情境 id → （金額加權前的結構分數，加權後的綜合分數）。改權重時這張表與 README／PR 一起改。
SCORES = {
    1: (0.7307, 0.8293),
    2: (0.5321, 0.6039),
    3: (1.0, 1.0),
    4: (0.2577, 0.2925),
    5: (0.0962, 0.1092),
    6: (0.9339, 0.9785),
    7: (0.1893, 0.2111),
    8: (0.0186, 0.0190),
}


def _tier(score: float) -> str:
    if score >= BLOCK_THRESHOLD:
        return "block"
    return "review" if score >= REVIEW_THRESHOLD else "pass"


def test_amount_factor_is_log_scaled_and_bounded() -> None:
    assert amount_factor(0) == 0.0
    assert amount_factor(1) == 0.0
    assert amount_factor(AMOUNT_FLOOR_USDT) == 0.0
    assert amount_factor(AMOUNT_CAP_USDT) == pytest.approx(1.0)
    assert amount_factor(AMOUNT_CAP_USDT * 100) == 1.0
    # 對數：每多一個數量級加同樣的量
    assert amount_factor(10_000) == pytest.approx(1 / 3)
    assert amount_factor(100_000) == pytest.approx(2 / 3)
    amounts = [1, 500, 1_000, 3_000, 9_000, 200_000, 500_000, 1_000_000, 5_000_000]
    factors = [amount_factor(a) for a in amounts]
    assert factors == sorted(factors)


@pytest.mark.parametrize("structural", [0.0, 0.05, 0.3, 0.6, 0.7307, 0.95, 1.0])
@pytest.mark.parametrize("amount", [1, 1_000, 50_000, 500_000, 10_000_000])
def test_weight_only_adds_and_is_capped(structural: float, amount: float) -> None:
    weighted = apply_amount_weight(structural, amount)
    assert weighted >= structural  # 只加不減
    assert weighted <= min(1.0, structural * (1 + AMOUNT_MAX_UPLIFT)) + 1e-12  # 有上限
    if structural == 0.0:
        assert weighted == 0.0  # 乾淨地址金額再大也是 0


def test_same_address_one_usdt_vs_half_million_differs() -> None:
    """審查提的問題：1 USDT 和 50 萬 USDT 原本同分。"""
    g = scenario.load_withdrawal_scenario()
    small = screen_withdrawal(g, "TOtcOut01", 1)
    large = screen_withdrawal(g, "TOtcOut01", 500_000)
    assert small["structural_score"] == large["structural_score"] == pytest.approx(0.7307, abs=1e-4)
    assert small["risk_score"] == small["structural_score"]
    assert large["risk_score"] > small["risk_score"]
    uplift = large["risk_score"] - large["structural_score"]
    assert large["amount_uplift"] == pytest.approx(uplift, abs=1e-4)


def test_eight_scenarios_keep_their_decisions_and_scores() -> None:
    """硬性條件：八個情境的三級處置與加權前完全相同；分數表鎖定。"""
    for item in client.get("/scenarios").json():
        body = client.post(
            "/screen", json={"target": item["target"], "amount_usdt": item["amount_usdt"]}
        ).json()
        structural, weighted = SCORES[item["id"]]
        assert body["structural_score"] == pytest.approx(structural, abs=1e-4), item["id"]
        assert body["risk_score"] == pytest.approx(weighted, abs=1e-4), item["id"]
        # 規則結論用加權前或加權後的分數算，結果一樣
        assert _tier(body["structural_score"]) == _tier(body["risk_score"]) == body["rule_decision"]
        assert body["decision"] == item["expect"], item["title_zh"]


def test_victim_is_not_escalated_by_a_large_amount() -> None:
    """被害人不連坐：上限金額也不會把放行推成加強審查。"""
    payload = {"target": "TVictim01", "amount_usdt": AMOUNT_CAP_USDT}
    body = client.post("/screen", json=payload).json()
    assert body["decision"] == "pass"
    assert body["risk_score"] < REVIEW_THRESHOLD
