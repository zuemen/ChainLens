"""旅行規則欄位核對（辦法第 7 條第 1 項第 3、4 款；合成資料）。"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from chainlens.api.main import app
from chainlens.compliance.travel_rule import (
    BASIC_FIELDS,
    THRESHOLD_TWD,
    USD_TWD_RATE,
    TravelRuleInfo,
    amount_twd,
    check_travel_rule,
    required_fields,
)
from chainlens.data import scenario

client = TestClient(app)
FULL = scenario.TRAVEL_RULE_INFO["TNormalUser01"]


def test_threshold_is_strictly_over_30000_twd() -> None:
    """條文是「逾新臺幣三萬元」：905 USDT 約 29,987 元不用加強資訊，906 USDT 要。"""
    info = TravelRuleInfo(**FULL)
    assert amount_twd(905) < THRESHOLD_TWD < amount_twd(906)
    assert required_fields(info, 905) == list(BASIC_FIELDS)
    assert len(required_fields(info, 906)) == 8
    exact = THRESHOLD_TWD / USD_TWD_RATE
    assert required_fields(info, exact) == list(BASIC_FIELDS)


def test_legal_person_fields() -> None:
    info = TravelRuleInfo(originator_type="legal", beneficiary_type="legal")
    req = required_fields(info, 10_000)
    assert "originator_official_id" in req and "originator_registered_address" in req
    assert "beneficiary_official_id" in req and "beneficiary_country" in req
    assert "originator_birth_date" not in req and "beneficiary_city" in req


def test_complete_info_passes() -> None:
    result = check_travel_rule(TravelRuleInfo(**FULL), 500_000)
    assert result["blocked"] is False
    assert result["missing"] == []
    assert result["over_threshold"] is True
    assert result["amount_twd"] == round(500_000 * USD_TWD_RATE)


@pytest.mark.parametrize("blank", [None, "", "   "])
def test_missing_extended_field_over_threshold_blocks(blank: str | None) -> None:
    info = TravelRuleInfo(**{**FULL, "originator_birth_date": blank})
    result = check_travel_rule(info, 10_000)
    assert result["blocked"] is True
    assert result["missing"] == ["originator_birth_date"]
    assert "轉出人出生日期" in result["reason_zh"]
    assert "第 7 條第 1 項第 3、4 款" in result["reason_zh"]
    assert "不得執行移轉" in result["reason_zh"]
    assert result["law_url"].endswith("pcode=G0380268&flno=7")


def test_extended_field_not_needed_under_threshold() -> None:
    info = TravelRuleInfo(**{**FULL, "originator_birth_date": None, "originator_address": None})
    assert check_travel_rule(info, 900)["blocked"] is False


def test_basic_field_missing_blocks_at_any_amount() -> None:
    info = TravelRuleInfo(**{**FULL, "beneficiary_name": ""})
    result = check_travel_rule(info, 1)
    assert result["blocked"] is True and result["missing"] == ["beneficiary_name"]


def test_every_scenario_ships_complete_info_so_decisions_stay() -> None:
    for item in client.get("/scenarios").json():
        assert item["travel_rule"]["originator_name"].startswith("合成")
        body = client.post(
            "/screen", json={"target": item["target"], "amount_usdt": item["amount_usdt"]}
        ).json()
        assert body["travel_rule"]["blocked"] is False, item["id"]
        assert body["travel_rule_blocked"] is False
        assert body["decision"] == item["expect"]


def test_api_blocks_a_pass_case_when_fields_missing_and_keeps_score() -> None:
    payload = {
        "target": "TNormalUser01",
        "amount_usdt": 500_000,
        "travel_rule": {**FULL, "beneficiary_country": "", "beneficiary_city": ""},
    }
    body = client.post("/screen", json=payload).json()
    assert body["decision"] == "block"
    assert body["rule_decision"] == "pass"
    assert body["travel_rule_blocked"] is True
    assert body["risk_score"] == pytest.approx(0.1092, abs=1e-4)  # 分數不受影響
    assert body["str_draft_zh"] is None  # 欄位缺漏不是可疑交易
    assert "旅行規則必要資訊缺漏" in body["decision_zh"]
    assert "接收人所在國家、接收人所在城市" in body["narrative_zh"]


def test_api_small_amount_only_needs_basic_fields() -> None:
    payload = {
        "target": "TNormalUser01",
        "amount_usdt": 900,
        "travel_rule": {k: FULL[k] for k in (*BASIC_FIELDS, "originator_type", "beneficiary_type")},
    }
    body = client.post("/screen", json=payload).json()
    assert body["decision"] == "pass"
    assert body["travel_rule"]["over_threshold"] is False


def test_frontend_fallback_carries_the_same_synthetic_info() -> None:
    """前端內建情境（API 失敗時用）與後端同一份合成資料。"""
    from pathlib import Path

    ts = (Path(__file__).parents[1] / "web/src/content/scenarios.ts").read_text(encoding="utf-8")
    for i, item in enumerate(scenario.SCENARIOS, start=1):
        info = item["travel_rule"]
        expected = (
            f"travelRule({i}, '{item['target']}', '{info['originator_name']}', "
            f"'{info['originator_birth_date']}', '{info['beneficiary_name']}')"
        )
        assert expected in ts, expected
