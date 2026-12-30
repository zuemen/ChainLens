"""警方通報地址監控清單（合成；虛擬資產服務法第 43 條第 4 項，已公布、尚未施行）。"""

from __future__ import annotations

import networkx as nx
from fastapi.testclient import TestClient

from chainlens.api.main import app
from chainlens.compliance.watchlist import LAW_URL, STATUS_ZH, load_watchlist, match_watchlist
from chainlens.data import scenario

client = TestClient(app)


def _list(*addresses: str) -> dict:
    return {
        "note_zh": "合成",
        "note_en": "synthetic",
        "entries": [
            {"address": a, "report_id": f"合成-{i}", "reported_at": "2026-01-01"}
            for i, a in enumerate(addresses)
        ],
    }


def test_synthetic_list_only_uses_scenario_addresses() -> None:
    data = load_watchlist()
    assert "合成" in data["note_zh"]
    g = scenario.load_withdrawal_scenario()
    for entry in data["entries"]:
        assert entry["address"] in g
        assert entry["report_id"].startswith("合成")


def test_target_and_upstream_hits_with_distance_and_path() -> None:
    g = nx.DiGraph([("A", "B"), ("B", "C"), ("C", "T"), ("T", "D")])
    result = match_watchlist(g, "T", _list("A", "D", "T"), max_hops=4)
    assert result["target_hit"] is True
    assert [(h["address"], h["distance"]) for h in result["hits"]] == [("T", 0), ("A", 3)]
    assert result["hits"][1]["path"] == ["A", "B", "C", "T"]  # 下游的 D 不算
    assert "持續監控" in result["summary_zh"]


def test_hop_limit() -> None:
    g = nx.DiGraph([("A", "B"), ("B", "C"), ("C", "T")])
    assert match_watchlist(g, "T", _list("A"), max_hops=2)["hits"] == []
    assert match_watchlist(g, "T", _list("A"), max_hops=3)["hits"][0]["distance"] == 3


def test_status_says_enacted_not_in_force() -> None:
    result = match_watchlist(nx.DiGraph(), "X", _list())
    assert result["status_zh"] == STATUS_ZH
    assert "條文已公布、尚未施行" in result["status_zh"]
    assert result["law_zh"] == "《虛擬資產服務法》第 43 條第 4 項"
    assert result["law_url"] == LAW_URL
    assert result["hits"] == [] and result["target_hit"] is False


def test_api_marks_hits_but_never_changes_decisions() -> None:
    expected_hits = {1: False, 2: False, 3: True, 4: False, 5: False, 6: False, 7: False, 8: False}
    for item in client.get("/scenarios").json():
        body = client.post(
            "/screen", json={"target": item["target"], "amount_usdt": item["amount_usdt"]}
        ).json()
        wl = body["watchlist"]
        assert wl["target_hit"] is expected_hits[item["id"]], item["id"]
        assert body["decision"] == item["expect"]
    # 被害人與正常用戶不會因上游有人被通報而被標
    victim = client.post("/screen", json={"target": "TVictim01", "amount_usdt": 500000}).json()
    assert victim["watchlist"]["hits"] == []
    flagship = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000}).json()
    assert [h["address"] for h in flagship["watchlist"]["hits"]] == [
        "TMule03",
        "TAggregator01",
        "TSupport01",
    ]
