"""網站專用端點測試：POST /screen 與 POST /graph。"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from chainlens.api.main import app

client = TestClient(app)


def test_screen_blocks_the_scenario_target() -> None:
    """本案主角：自身乾淨、上游髒，必須被關聯分數攔下。"""
    response = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000.0})
    assert response.status_code == 200
    body = response.json()
    assert body["target"] == "TOtcOut01"
    assert body["risk_score"] == pytest.approx(0.8293, abs=1e-4)
    assert body["structural_score"] == pytest.approx(0.7307, abs=1e-4)
    assert body["amount_uplift"] == pytest.approx(0.0986, abs=1e-4)
    assert body["self_score"] == pytest.approx(0.3268, abs=1e-4)
    assert body["association_score"] == pytest.approx(0.6, abs=1e-4)
    assert body["decision"] == "block"
    assert body["decision_zh"] == "暫緩出金並啟動人工審查"
    # 6 個圖樣中心＋7 個下游執行層（車手、剝洋蔥中繼）；貢獻最大者為集資主錢包
    assert len(body["associations"]) == 13
    assert body["associations"][0]["risky_node"] == "TAggregator01"
    assert body["str_draft_zh"]
    assert body["evidence"]["motif_hits"] == []  # 自身不命中任何圖樣，這是整個 Demo 的論點


def test_screen_passes_the_control_target() -> None:
    """對照組：同一套引擎不得誤殺正常用戶。"""
    response = client.post("/screen", json={"target": "TNormalUser01", "amount_usdt": 500000.0})
    assert response.status_code == 200
    body = response.json()
    assert body["risk_score"] == pytest.approx(0.1092, abs=1e-4)
    assert body["structural_score"] == pytest.approx(0.0962, abs=1e-4)
    assert body["decision"] == "pass"
    assert body["associations"] == []
    assert body["str_draft_zh"] is None


def test_screen_returns_graph_and_highlight_path() -> None:
    response = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000.0})
    body = response.json()
    assert body["graph"]["meta"]["node_count"] == 53
    assert body["graph"]["meta"]["edge_count"] == 63
    assert body["highlight_path"] == ["TAggregator01", "TMule03", "TOtcOut01"]


def test_screen_highlight_path_empty_when_no_associations() -> None:
    response = client.post("/screen", json={"target": "TNormalUser01", "amount_usdt": 500000.0})
    assert response.json()["highlight_path"] == []


def test_screen_rejects_targets_outside_the_scenario() -> None:
    """白名單：避免端點淪為任意圖計算的公開資源。"""
    response = client.post("/screen", json={"target": "TAggregator01", "amount_usdt": 1000.0})
    assert response.status_code == 400
    assert response.json()["detail"] == "target 需為劇本情境中的出金地址"


def test_screen_rejects_non_positive_amount() -> None:
    response = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 0})
    assert response.status_code == 422


def test_cors_headers_present() -> None:
    response = client.options(
        "/screen",
        headers={
            "Origin": "https://example.vercel.app",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "*"


def test_graph_example_mode_contract() -> None:
    response = client.post("/graph", json={"mode": "example"})
    assert response.status_code == 200
    body = response.json()
    assert body["meta"]["node_count"] == 25
    assert body["meta"]["total_node_count"] == 25
    assert body["meta"]["edge_count"] == 23
    assert body["meta"]["truncated"] is False  # 25 遠低於 300 上限
    assert body["meta"]["story_zh"] is None
    assert len(body["nodes"]) == 25
    assert {n["role"] for n in body["nodes"]} == {"normal"}


def test_graph_example_mode_returns_sna_table() -> None:
    body = client.post("/graph", json={"mode": "example"}).json()
    assert len(body["sna"]) == 15
    scores = [row["score"] for row in body["sna"]]
    assert scores == sorted(scores, reverse=True)


def test_graph_tron_mode_requires_address() -> None:
    response = client.post("/graph", json={"mode": "tron"})
    assert response.status_code == 400
    assert response.json()["detail"] == "tron 模式需提供 address"


def test_graph_tron_mode_rejects_malformed_address() -> None:
    response = client.post("/graph", json={"mode": "tron", "address": "not-an-address"})
    assert response.status_code == 400
    assert "合法 TRON 主網地址" in response.json()["detail"]


def test_graph_tron_failure_returns_502_not_a_silent_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """抓取失敗必須誠實回錯，不得偷偷改用範例圖冒充真實資料。"""
    import httpx

    from chainlens.api import main as api_main

    def boom(*args: object, **kwargs: object) -> None:
        raise httpx.ConnectError("network down")

    monkeypatch.setattr(api_main.tron, "fetch_two_hop_graph", boom)
    monkeypatch.setenv("CHAINLENS_API_KEY", "secret-key")
    response = client.post(
        "/graph",
        json={"mode": "tron", "address": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"},
        headers={"X-API-Key": "secret-key"},
    )
    assert response.status_code == 502
    assert "TScamCollector001" not in response.text


def test_graph_tron_empty_result_returns_404(monkeypatch: pytest.MonkeyPatch) -> None:
    import networkx as nx

    from chainlens.api import main as api_main

    monkeypatch.setattr(
        api_main.tron, "fetch_two_hop_graph", lambda *a, **k: nx.DiGraph()
    )
    monkeypatch.setenv("CHAINLENS_API_KEY", "secret-key")
    response = client.post(
        "/graph",
        json={"mode": "tron", "address": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"},
        headers={"X-API-Key": "secret-key"},
    )
    assert response.status_code == 404
    assert "查無 USDT 轉帳" in response.json()["detail"]


def test_graph_tron_live_fetch_requires_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """未設定金鑰時，/graph 的 tron 實抓路徑必須回 503 而非照打 TronGrid。"""
    from chainlens.api import main as api_main

    def must_not_be_called(*args: object, **kwargs: object) -> None:
        raise AssertionError("未授權就不該呼叫 TronGrid")

    monkeypatch.delenv("CHAINLENS_API_KEY", raising=False)
    monkeypatch.setattr(api_main.tron, "fetch_two_hop_graph", must_not_be_called)
    response = client.post(
        "/graph",
        json={"mode": "tron", "address": "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"},
    )
    assert response.status_code == 503


def test_graph_rejects_unknown_mode() -> None:
    response = client.post("/graph", json={"mode": "elliptic"})
    assert response.status_code == 422


def test_rate_limit_returns_429_when_exceeded(monkeypatch: pytest.MonkeyPatch) -> None:
    """公開端點必須有每 IP 限流，避免被拿來打成阻斷服務。"""
    from collections import defaultdict, deque

    from chainlens.api import main as api_main

    monkeypatch.setattr(api_main, "_RATE_LIMIT", 2)
    monkeypatch.setattr(api_main, "_rate_hits", defaultdict(deque))
    body = {"mode": "example"}
    assert client.post("/graph", json=body).status_code == 200
    assert client.post("/graph", json=body).status_code == 200
    third = client.post("/graph", json=body)
    assert third.status_code == 429
    assert "過於頻繁" in third.json()["detail"]


def test_graph_scenario_mode_matches_screening_case() -> None:
    """工作台的 scenario 模式與 /screen 是同一個案子（同一份劇本圖）。"""
    graph = client.post("/graph", json={"mode": "scenario"}).json()
    screen = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000}).json()
    assert {n["id"] for n in graph["nodes"]} == {n["id"] for n in screen["graph"]["nodes"]}
    assert len(graph["edges"]) == len(screen["graph"]["edges"])


def test_str_draft_wording_is_consistent() -> None:
    """STR 草稿不得把自身分數稱為綜合分數，也不得對無標註圖宣稱「已知非法」。"""
    draft = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000}).json()[
        "str_draft_zh"
    ]
    assert "自身結構風險評分 0.33" in draft
    assert "綜合風險評分 0.33" not in draft
    assert "已知非法" not in draft
    assert "in_degree" not in draft


@pytest.mark.parametrize(
    ("target", "decision", "structural", "risk"),
    [
        ("TOtcOut01", "block", 0.7307, 0.8293),  # 自身乾淨、上游 2 階是集資主錢包
        ("TDownstream01", "review", 0.5321, 0.6039),  # 贓款再轉一手：3 階關聯 → 加強審查
        ("TMule03", "block", 1.0, 1.0),  # 車手本身即命中圖樣
        ("TVictim01", "pass", 0.2577, 0.2925),  # 被害人不連坐
        ("TNormalUser01", "pass", 0.0962, 0.1092),  # 正常用戶
    ],
)
def test_screen_demo_cases_cover_all_three_tiers(
    target: str, decision: str, structural: float, risk: float
) -> None:
    """五個示範情境涵蓋暫緩／加強審查／放行三級處置，分數鎖定以免 Demo 與簡報漂移。

    structural 是金額加權前的結構分數（2026-12-30 前的「綜合」），risk 是加權後。
    """
    body = client.post("/screen", json={"target": target, "amount_usdt": 500000}).json()
    assert body["decision"] == decision
    assert body["structural_score"] == pytest.approx(structural, abs=1e-4)
    assert body["risk_score"] == pytest.approx(risk, abs=1e-4)


def test_downstream_case_does_not_shift_flagship_numbers() -> None:
    """延伸情境用獨立旗標建圖，招牌情境的三個數字不得受影響。"""
    client.post("/screen", json={"target": "TDownstream01", "amount_usdt": 500000})
    body = client.post("/screen", json={"target": "TOtcOut01", "amount_usdt": 500000}).json()
    assert (body["self_score"], body["association_score"]) == (
        pytest.approx(0.3268, abs=1e-4),
        pytest.approx(0.6, abs=1e-4),
    )
