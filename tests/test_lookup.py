"""POST /lookup（任意真實地址）測試：全部以假資料取代網路，不打 TronGrid 與以太坊節點。"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import httpx
import networkx as nx
import pytest
from fastapi.testclient import TestClient

from chainlens.api import lookup as lookup_mod
from chainlens.api.main import app
from chainlens.data import facts, tron

client = TestClient(app)

FROZEN_TRON = "TKPeVHmRfpLCKH34k3t1fT2hxnHzJMCCzv"  # USDT AddedBlackList，區塊 88460687
UNFROZEN_TRON = "TZ5AwxrieGGBivxj2t2p5ttcgYAcSg9GXe"  # RemovedBlackList，區塊 88257564
OFAC_ETH = "0x983a81ca6FB1e441266D2FbcB7D8E530AC2E05A2"
FORBIDDEN = ("洗錢", "詐騙", "暫緩出金", "予以放行", "高風險", "中風險", "低風險")
FORBIDDEN_EN = ("laundering", "fraud", "high risk", "medium risk", "low risk")


@pytest.fixture(autouse=True)
def _fresh_cache() -> None:
    lookup_mod.clear_cache()


def _fake_facts(address: str, chain: str) -> dict[str, Any]:
    frozen = address == FROZEN_TRON
    freezes = [{"token": "USDT", "chain": "TRON", "blacklisted": frozen, "problem": None}]
    return {
        "ofac": facts.ofac_lookup(address),
        "freezes": freezes,
        "freeze_event": facts.freeze_event_lookup(address) if chain == "tron" else None,
        "any_hit": frozen,
    }


def _relabelled_example(center: str) -> nx.DiGraph:
    g = tron.load_example_graph()
    g = nx.relabel_nodes(g, {g.graph["center"]: center})
    g.graph.update(center=center, partial=False, neighbors_fetched=8, neighbors_total=8)
    return g


def test_tron_to_hex_checks_checksum() -> None:
    assert facts.tron_to_hex(FROZEN_TRON) == "675863f0f6fcf33142a388353b3a9489e78d21de"
    with pytest.raises(ValueError):
        facts.tron_to_hex(FROZEN_TRON[:-1] + "V")  # 最後一碼大小寫改掉 → 校驗碼錯


def test_detect_chain_and_clean() -> None:
    assert facts.detect_chain(facts.clean_address(f" {FROZEN_TRON}​\n")) == "tron"
    assert facts.detect_chain(OFAC_ETH) == "evm"
    assert facts.detect_chain("bc1qxyz") == "unknown"


def test_ofac_snapshot_hit_is_case_insensitive_for_evm() -> None:
    hit = facts.ofac_lookup(OFAC_ETH.lower())
    assert hit["hit"] and {"ETH", "USDT"} <= set(hit["lists"])
    assert hit["list_date"].startswith("2026-")
    assert not facts.ofac_lookup(UNFROZEN_TRON)["hit"]


def test_freeze_event_snapshot() -> None:
    ev = facts.freeze_event_lookup(FROZEN_TRON)
    assert ev["found"] and ev["event"] == "AddedBlackList" and ev["block"] == 88460687
    assert facts.freeze_event_lookup(UNFROZEN_TRON)["event"] == "RemovedBlackList"


def test_eth_not_frozen_needs_two_nodes(monkeypatch: pytest.MonkeyPatch) -> None:
    answers = iter([False, RuntimeError])

    def fake_call(_client: Any, rpc: str, to: str, data: str) -> bool:
        value = next(answers)
        if value is RuntimeError:
            raise httpx.ConnectError("down")
        return value

    monkeypatch.setattr(facts, "_eth_call", fake_call)
    out = facts._read_eth_issuer(OFAC_ETH, facts.ETH_ISSUERS[0], httpx.Client())
    assert out["blacklisted"] is None and "沒有第二個節點確認" in out["problem"]


def test_eth_frozen_needs_two_nodes_too(monkeypatch: pytest.MonkeyPatch) -> None:
    answers = iter([True, RuntimeError])

    def fake_call(_client: Any, rpc: str, to: str, data: str) -> bool:
        value = next(answers)
        if value is RuntimeError:
            raise httpx.ConnectError("down")
        return value

    monkeypatch.setattr(facts, "_eth_call", fake_call)
    out = facts._read_eth_issuer(OFAC_ETH, facts.ETH_ISSUERS[0], httpx.Client())
    assert out["blacklisted"] is None and "沒有第二個節點確認" in out["problem"]
    assert "no second node" in out["problem_en"]


def test_eth_frozen_when_both_nodes_agree(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(facts, "_eth_call", lambda *_: True)
    out = facts._read_eth_issuer(OFAC_ETH, facts.ETH_ISSUERS[0], httpx.Client())
    assert out["blacklisted"] is True and out["problem"] is None


def test_eth_nodes_disagree_is_unconfirmed(monkeypatch: pytest.MonkeyPatch) -> None:
    for first, second in ((True, False), (False, True)):
        answers = iter([first, second])
        monkeypatch.setattr(facts, "_eth_call", lambda *_, it=answers: next(it))
        out = facts._read_eth_issuer(OFAC_ETH, facts.ETH_ISSUERS[0], httpx.Client())
        assert out["blacklisted"] is None and "不一致" in out["problem"]


def test_lookup_rejects_bad_input() -> None:
    assert client.post("/lookup", json={"address": "hello"}).status_code == 400
    bad_checksum = client.post("/lookup", json={"address": FROZEN_TRON[:-1] + "V"})
    assert bad_checksum.status_code == 400 and "校驗碼" in bad_checksum.json()["detail"]
    assert client.post("/lookup", json={"address": "TOtcOut01"}).status_code == 400
    assert client.post("/lookup", json={"address": "x" * 81}).status_code == 422


def test_lookup_tron_facts_and_model(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(facts, "check_facts", _fake_facts)
    calls: list[str] = []

    def fake_fetch(address: str, **_: Any) -> nx.DiGraph:
        calls.append(address)
        return _relabelled_example(address)

    monkeypatch.setattr(tron, "fetch_two_hop_graph", fake_fetch)
    response = client.post("/lookup", json={"address": f"  {FROZEN_TRON} "})
    assert response.status_code == 200
    body = response.json()
    assert body["chain"] == "tron" and body["address"] == FROZEN_TRON
    assert body["facts"]["freezes"][0]["blacklisted"] is True
    assert body["facts"]["freeze_event"]["event"] == "AddedBlackList"
    model = body["model"]
    assert model["available"] and 0 <= model["rule_score"] <= 1
    assert model["gnn_score"] is not None
    assert 0 <= model["behaviour_score"] <= 1
    assert model["signals_zh"] and model["caveat_zh"]
    roles = {n["id"]: n["role_zh"] for n in model["graph"]["nodes"]}
    assert roles[FROZEN_TRON] == "查詢的地址"
    assert "正常交易地址" not in roles.values()
    assert body["decision_note_zh"] == "實際處置由法遵人員決定。"
    assert model["signals_en"] and model["caveat_en"] and body["decision_note_en"]
    assert "up to 8 of its counterparties" in model["transfer_note_en"]
    note_zh = model["transfer_note_zh"]
    assert "2 階" not in note_zh and "最多 8 個對手方" in note_zh
    text = json.dumps(body, ensure_ascii=False)
    for word in FORBIDDEN:
        assert word not in text, word
    # 英文敘事同樣不得出現結論性字眼（caveat 的免責說明除外）
    en_text = json.dumps(
        {k: v for k, v in model.items() if k.endswith("_en") and k != "caveat_en"}
        | {"nodes": [n.get("narrative_en", "") for n in model["graph"]["nodes"]]},
        ensure_ascii=False,
    ).lower()
    for word in FORBIDDEN_EN:
        assert word not in en_text, word

    # 第二次命中快取，不再抓圖
    again = client.post("/lookup", json={"address": FROZEN_TRON}).json()
    assert again["cached"] is True and calls == [FROZEN_TRON]


def test_lookup_evm_has_no_graph(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(facts, "check_facts", _fake_facts)
    body = client.post("/lookup", json={"address": OFAC_ETH}).json()
    assert body["chain"] == "evm"
    assert body["facts"]["ofac"]["hit"] is True
    assert body["model"]["available"] is False
    assert "只支援 TRON USDT" in body["model"]["reason_zh"]


def test_lookup_trongrid_failure_keeps_facts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(facts, "check_facts", _fake_facts)

    def boom(*_: Any, **__: Any) -> nx.DiGraph:
        raise httpx.ConnectError("down")

    monkeypatch.setattr(tron, "fetch_two_hop_graph", boom)
    body = client.post("/lookup", json={"address": UNFROZEN_TRON}).json()
    assert body["model"]["available"] is False and body["model"]["retryable"] is True
    assert body["facts"]["freeze_event"]["event"] == "RemovedBlackList"
    assert lookup_mod._cache_get(UNFROZEN_TRON) is None  # 失敗結果不快取


def test_lookup_can_be_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CHAINLENS_LOOKUP_ENABLED", "0")
    assert client.post("/lookup", json={"address": FROZEN_TRON}).status_code == 503


def test_two_hop_deadline_returns_partial(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    center = FROZEN_TRON

    def fake_fetch(address: str, api_key: str | None, _client: Any) -> list[dict[str, Any]]:
        if address == center:
            return [
                {"tx_id": f"t{i}", "from": f"TPeer{i}", "to": center, "amount": 1.0, "timestamp": i}
                for i in range(5)
            ]
        return []

    monkeypatch.setattr(tron, "_fetch_transfers", fake_fetch)
    g = tron.fetch_two_hop_graph(center, cache_dir=tmp_path, deadline=time.monotonic() - 1)
    assert g.graph["partial"] is True and g.graph["neighbors_fetched"] == 0
    assert not list(tmp_path.iterdir())  # 部分結果不寫快取


def _fake_response(status: int, payload: dict[str, Any] | None = None) -> httpx.Response:
    request = httpx.Request("GET", "https://api.trongrid.io/v1/accounts/x/transactions/trc20")
    return httpx.Response(status, json=payload or {"data": []}, request=request)


def test_fetch_transfers_backs_off_and_retries_once_on_429(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sleeps: list[float] = []
    monkeypatch.setattr(tron.time, "sleep", lambda s: sleeps.append(s))
    responses = iter([_fake_response(429), _fake_response(200)])

    class FakeClient:
        calls = 0

        def get(self, *_: Any, **__: Any) -> httpx.Response:
            FakeClient.calls += 1
            return next(responses)

    assert tron._fetch_transfers(FROZEN_TRON, "key", FakeClient()) == []  # type: ignore[arg-type]
    assert FakeClient.calls == 2 and sleeps == [tron.RATE_LIMIT_BACKOFF_SECONDS]


def test_fetch_transfers_gives_up_after_second_429(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(tron.time, "sleep", lambda _s: None)

    class FakeClient:
        calls = 0

        def get(self, *_: Any, **__: Any) -> httpx.Response:
            FakeClient.calls += 1
            return _fake_response(429)

    with pytest.raises(httpx.HTTPStatusError) as info:
        tron._fetch_transfers(FROZEN_TRON, "key", FakeClient())  # type: ignore[arg-type]
    assert tron.is_rate_limited(info.value) and FakeClient.calls == 2


def test_partial_reason_names_rate_limit_not_deadline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    center = FROZEN_TRON

    def fake_fetch(address: str, api_key: str | None, _client: Any) -> list[dict[str, Any]]:
        if address == center:
            return [
                {"tx_id": f"t{i}", "from": f"TPeer{i}", "to": center, "amount": 1.0, "timestamp": i}
                for i in range(3)
            ]
        if address == "TPeer1":
            raise httpx.HTTPStatusError("429", request=None, response=_fake_response(429))  # type: ignore[arg-type]
        return []

    monkeypatch.setattr(tron, "_fetch_transfers", fake_fetch)
    g = tron.fetch_two_hop_graph(center, cache_dir=tmp_path, deadline=time.monotonic() + 60)
    assert g.graph["partial"] is True and g.graph["neighbors_fetched"] == 2
    assert g.graph["skipped"] == {"deadline": 0, "rate_limited": 1, "error": 0}
    zh, en = lookup_mod._partial_text(g)
    assert zh is not None and en is not None
    assert "限流" in zh and "429" in zh and "時限" not in zh and "時間內" not in zh
    assert "rate-limited" in en and "2 of 3" in en


def test_partial_reason_for_deadline() -> None:
    g = nx.DiGraph()
    g.graph.update(
        partial=True,
        neighbors_fetched=1,
        neighbors_total=8,
        skipped={"deadline": 7, "rate_limited": 0, "error": 0},
    )
    zh, _ = lookup_mod._partial_text(g)
    assert zh is not None and "7 個因查詢時限" in zh and "限流" not in zh


def test_lookup_member_of_others_pattern_is_not_called_own(monkeypatch: pytest.MonkeyPatch) -> None:
    """只是別人「快速分散」的收款方時，不可寫成「這個地址本身」符合圖樣。"""
    hub = "THubHubHubHubHubHubHubHubHubHubHub"
    target = UNFROZEN_TRON
    monkeypatch.setattr(facts, "check_facts", _fake_facts)

    def fake_fetch(address: str, **_: Any) -> nx.DiGraph:
        g = nx.DiGraph()
        for i in range(12):
            g.add_edge(f"TSrc{i:02d}", hub, amount=1000.0, timestamp=1_700_000_000 + i)
        for i in range(10):
            dst = target if i == 0 else f"TDst{i:02d}"
            g.add_edge(hub, dst, amount=900.0, timestamp=1_700_000_100 + i)
        g.graph.update(center=address, partial=False, neighbors_fetched=1, neighbors_total=1)
        return g

    monkeypatch.setattr(tron, "fetch_two_hop_graph", fake_fetch)
    body = client.post("/lookup", json={"address": target}).json()
    signals = " ".join(body["model"]["signals_zh"])
    signals_en = " ".join(body["model"]["signals_en"])
    assert "這個地址本身" not in signals
    assert "own transfers" not in signals_en
    assert "轉帳對象之一" in signals


def test_lookup_busy_address_gets_no_behaviour_score(monkeypatch: pytest.MonkeyPatch) -> None:
    """最近 200 筆已滿的地址只看得到片段：不給行為相似度，並說明原因。"""
    monkeypatch.setattr(facts, "check_facts", _fake_facts)
    rows = [
        {"from": f"TSrc{i:03d}", "to": UNFROZEN_TRON, "amount": 10.0, "timestamp": 86_400 + i}
        for i in range(200)
    ]
    monkeypatch.setattr(
        tron, "fetch_two_hop_graph", lambda *_, **__: tron.build_graph_from_transfers(rows)
    )
    model = client.post("/lookup", json={"address": UNFROZEN_TRON}).json()["model"]
    assert model["behaviour_score"] is None
    assert any("行為相似度不適用" in line for line in model["signals_zh"])


def test_lookup_full_page_with_approval_gets_no_behaviour_score(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """整頁抓滿 200 筆、其中 1 筆是授權：濾掉後剩 199 筆，仍然不是完整紀錄，不給分。"""
    monkeypatch.setattr(facts, "check_facts", _fake_facts)
    data = [
        {
            "transaction_id": f"t{i}",
            "from": f"TSrc{i:03d}",
            "to": UNFROZEN_TRON,
            "value": "10000000",
            "block_timestamp": 86_400_000 + i,
            "type": "Approval" if i == 0 else "Transfer",
        }
        for i in range(200)
    ]

    def fake_get(self: httpx.Client, url: str, **_: Any) -> httpx.Response:
        rows = data if UNFROZEN_TRON in url else []
        return httpx.Response(200, json={"data": rows}, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx.Client, "get", fake_get)
    monkeypatch.setattr(tron, "ANON_DELAY_SECONDS", 0)
    g = tron.fetch_two_hop_graph(UNFROZEN_TRON, cache_dir=None)
    assert g.graph["center_page_full"] is True
    monkeypatch.setattr(tron, "fetch_two_hop_graph", lambda *_, **__: g)
    model = client.post("/lookup", json={"address": UNFROZEN_TRON}).json()["model"]
    assert model["behaviour_score"] is None


def test_lookup_large_single_transfer_scores_above_small_activity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """方向檢查：少數大額進出的分數要高於很多小額往來（和真實凍結資料的方向一致）。"""
    monkeypatch.setattr(facts, "check_facts", _fake_facts)
    scores = []
    for count, amount in ((3, 200_000.0), (60, 20.0)):
        lookup_mod.clear_cache()
        rows = [
            {"from": f"TSrc{i:02d}", "to": UNFROZEN_TRON, "amount": amount, "timestamp": 86_400 * i}
            for i in range(count)
        ]
        monkeypatch.setattr(
            tron, "fetch_two_hop_graph", lambda *_, r=rows, **__: tron.build_graph_from_transfers(r)
        )
        body = client.post("/lookup", json={"address": UNFROZEN_TRON}).json()
        scores.append(body["model"]["behaviour_score"])
    assert scores[0] > scores[1]
