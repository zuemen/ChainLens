"""真實地址的「事實比對」：OFAC SDN 名單快照＋穩定幣發行商凍結名單（鏈上即時讀取）。

這裡只回報可查證的事實，每一項附來源與日期，不做風險判斷：

- OFAC SDN 數位貨幣地址：讀隨套件附帶的日期快照（ofac_snapshot.json，
  由 0xB10C/ofac-sanctioned-digital-currency-addresses〔MIT〕自 OFAC 官方 SDN 名單擷取）。
  OFAC 自己說地址清單「不太可能完整」，所以未命中不等於沒問題。
- TRON USDT：即時讀 USDT 合約的 isBlackListed(address)（TronGrid，無金鑰也可匿名讀），
  並在 AddedBlackList／RemovedBlackList 事件快照（usdt_freeze_events.json）裡找對應的區塊與交易。
- Ethereum：即時讀 9 個穩定幣合約的凍結函式（USDC、USDT、PYUSD、USDG、RLUSD、EURC、USDP、
  AUSD、USDtb），走兩個免金鑰的公開節點。「已凍結」與「未凍結」都要兩個節點一致才採信，
  任一節點讀不到或答案不同就回「無法確認」，不猜。

做法與合約位址取自本作者另一個專案的唯讀參考實作（site-b/js/freeze-check.js、usdc-check.js、
sanctions.js），在此改寫為 Python。所有請求只帶地址，不帶任何個人資料。
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

import httpx

DATA_DIR = Path(__file__).resolve().parent
OFAC_FILE = DATA_DIR / "ofac_snapshot.json"
FREEZE_EVENTS_FILE = DATA_DIR / "usdt_freeze_events.json"

TRON_API = "https://api.trongrid.io"
USDT_TRON_CONTRACT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
ETH_RPCS = ("https://ethereum-rpc.publicnode.com", "https://eth.drpc.org")
HTTP_TIMEOUT = 12.0
USER_AGENT = "chainlens-lookup/0.1"

TRON_RE = re.compile(r"^T[1-9A-HJ-NP-Za-km-z]{33}$")
EVM_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
_B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
# 貼上時常夾帶的空白與不可見字元（零寬空白、BOM、軟連字號等），任何地址都不會含有
_INVISIBLE = re.compile("[\\s­᠎​-‍⁠﻿]")

# 9 個以太坊穩定幣合約與其凍結查詢函式（selector = keccak256(簽章) 前 4 bytes）
ETH_ISSUERS: tuple[dict[str, str], ...] = (
    {
        "token": "USDC",
        "issuer": "Circle",
        "contract": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        "fn": "isBlacklisted",
        "selector": "0xfe575a87",
    },
    {
        "token": "USDT",
        "issuer": "Tether",
        "contract": "0xdAC17F958D2ee523a2206206994597C13D831ec7",
        "fn": "isBlackListed",
        "selector": "0xe47d6060",
    },
    {
        "token": "PYUSD",
        "issuer": "Paxos",
        "contract": "0x6c3ea9036406852006290770BEdFcAbA0e23A0e8",
        "fn": "isFrozen",
        "selector": "0xe5839836",
    },
    {
        "token": "USDG",
        "issuer": "Paxos",
        "contract": "0xe343167631d89B6Ffc58B88d6b7fB0228795491D",
        "fn": "isFrozen",
        "selector": "0xe5839836",
    },
    {
        "token": "RLUSD",
        "issuer": "Ripple",
        "contract": "0x8292Bb45bf1Ee4d140127049757C2E0fF06317eD",
        "fn": "accountPaused",
        "selector": "0xbc8c4b4f",
    },
    {
        "token": "EURC",
        "issuer": "Circle",
        "contract": "0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c",
        "fn": "isBlacklisted",
        "selector": "0xfe575a87",
    },
    {
        "token": "USDP",
        "issuer": "Paxos",
        "contract": "0x8E870D67F660D95d5be530380D0eC0bd388289E1",
        "fn": "isFrozen",
        "selector": "0xe5839836",
    },
    {
        "token": "AUSD",
        "issuer": "Agora",
        "contract": "0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a",
        "fn": "isAccountFrozen",
        "selector": "0xe816d97f",
    },
    {
        "token": "USDtb",
        "issuer": "Ethena",
        "contract": "0xC139190F447e929f090Edeb554D95AbB8b18aC1C",
        "fn": "isBlocked",
        "selector": "0xfbac3951",
    },
)


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean_address(raw: str) -> str:
    """去掉貼上時夾帶的空白與不可見字元。"""
    return _INVISIBLE.sub("", raw or "")


def _b58decode(text: str) -> bytes:
    num = 0
    for ch in text:
        num = num * 58 + _B58.index(ch)
    body = num.to_bytes((num.bit_length() + 7) // 8, "big")
    pad = len(text) - len(text.lstrip("1"))
    return b"\x00" * pad + body


def tron_to_hex(address: str) -> str:
    """TRON Base58Check 地址 → 20 bytes 十六進位（不含 0x41 前綴）；校驗碼錯誤時拋 ValueError。"""
    if not TRON_RE.match(address):
        raise ValueError("不是 TRON 地址格式")
    raw = _b58decode(address)
    if len(raw) != 25 or raw[0] != 0x41:
        raise ValueError("不是 TRON 主網地址")
    payload, checksum = raw[:21], raw[21:]
    if hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4] != checksum:
        raise ValueError("TRON 地址校驗碼錯誤（大小寫有差別）")
    return payload[1:].hex()


def detect_chain(address: str) -> str:
    """'tron'、'evm' 或 'unknown'。TRON 會驗校驗碼。"""
    if EVM_RE.match(address):
        return "evm"
    if TRON_RE.match(address):
        try:
            tron_to_hex(address)
        except ValueError:
            return "unknown"
        return "tron"
    return "unknown"


# ── OFAC SDN 快照 ─────────────────────────────────────────────────────────────


@lru_cache(maxsize=1)
def _ofac() -> tuple[dict[str, Any], dict[str, list[str]]]:
    snap = json.loads(OFAC_FILE.read_text(encoding="utf-8"))
    index: dict[str, list[str]] = {}
    for asset, lst in snap["lists"].items():
        for addr in lst["addresses"]:
            key = addr.lower() if EVM_RE.match(addr) else addr
            index.setdefault(key, []).append(asset)
    return snap, index


def ofac_info() -> dict[str, Any]:
    snap, index = _ofac()
    return {
        "name_zh": "OFAC 特別指定國民（SDN）名單：數位貨幣地址",
        "name_en": "OFAC Specially Designated Nationals (SDN) list: digital-currency addresses",
        # 這是 0xB10C 擷取版的 commit 日期，不是 OFAC 官方名單的發布日期
        "list_date": snap["extracted_by"]["commit_date"],
        "downloaded_at": snap["downloaded_at"],
        "official_source": snap["official_source"][0],
        "extracted_by": snap["extracted_by"]["repo"],
        "license": snap["extracted_by"].get("license", ""),
        "unique_addresses": len(index),
        "note_zh": "OFAC 表示其數位貨幣地址清單「不太可能完整」：未命中不代表沒問題。",
        "note_en": (
            "OFAC says its digital-currency address listings are \"not likely to be exhaustive\": "
            "no match does not mean no problem."
        ),
    }


def ofac_lookup(address: str) -> dict[str, Any]:
    _, index = _ofac()
    key = address.lower() if EVM_RE.match(address) else address
    lists = sorted(set(index.get(key, [])))
    return {"hit": bool(lists), "lists": lists, **ofac_info()}


# ── TRON USDT 凍結 ───────────────────────────────────────────────────────────


@lru_cache(maxsize=1)
def _freeze_events() -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]]]:
    snap = json.loads(FREEZE_EVENTS_FILE.read_text(encoding="utf-8"))
    by_addr: dict[str, list[dict[str, Any]]] = {}
    for ev in snap["events"]:
        by_addr.setdefault(ev["address"], []).append(ev)
    for evs in by_addr.values():
        evs.sort(key=lambda e: e["block"], reverse=True)
    return snap, by_addr


def freeze_event_lookup(address: str) -> dict[str, Any]:
    """在 USDT（TRON）凍結事件快照中找此地址的最新事件。快照只涵蓋特定區塊範圍。"""
    snap, by_addr = _freeze_events()
    events = by_addr.get(address, [])
    latest = events[0] if events else None
    return {
        "found": latest is not None,
        "event": latest["event"] if latest else None,
        "block": latest["block"] if latest else None,
        "block_time": latest["block_time"] if latest else None,
        "tx": latest["tx"] if latest else None,
        "tronscan": f"https://tronscan.org/#/transaction/{latest['tx']}" if latest else None,
        "window_from_block": snap["window"]["from_block"],
        "window_to_block": snap["window"]["to_block"],
        "fetched_at": snap["fetched_at"],
        "source": snap["sources"][0].split("?")[0],
    }


def read_tron_usdt_blacklisted(address: str, client: httpx.Client) -> dict[str, Any]:
    """即時讀 USDT（TRC-20）合約 isBlackListed(address)。失敗回 blacklisted=None 並附原因。"""
    api_key = os.getenv("TRONGRID_API_KEY")
    headers = {"User-Agent": USER_AGENT, "Content-Type": "application/json"}
    if api_key:
        headers["TRON-PRO-API-KEY"] = api_key
    base = {
        "token": "USDT",
        "issuer": "Tether",
        "chain": "TRON",
        "contract": USDT_TRON_CONTRACT,
        "fn": "isBlackListed",
        "source": "api.trongrid.io",
        "read_at": _now(),
    }
    last: Exception | None = None
    for attempt in range(2):  # TronGrid 匿名限流時回 HTTP 200＋Error 欄位，等一下重試一次
        if attempt:
            time.sleep(1.5)
        try:
            return {
                **base,
                "blacklisted": _trigger_is_blacklisted(address, client, headers),
                "problem": None,
                "problem_en": None,
            }
        except (httpx.HTTPError, ValueError) as exc:
            last = exc
    assert last is not None
    return {**base, "blacklisted": None, "problem": _problem(last), "problem_en": _problem_en(last)}


def _trigger_is_blacklisted(address: str, client: httpx.Client, headers: dict[str, str]) -> bool:
    res = client.post(
        f"{TRON_API}/wallet/triggerconstantcontract",
        json={
            "owner_address": USDT_TRON_CONTRACT,
            "contract_address": USDT_TRON_CONTRACT,
            "function_selector": "isBlackListed(address)",
            "parameter": tron_to_hex(address).rjust(64, "0"),
            "visible": True,
        },
        headers=headers,
        timeout=HTTP_TIMEOUT,
    )
    res.raise_for_status()
    body = res.json()
    if body.get("Error"):
        raise ValueError("TronGrid 限流")
    word = (body.get("constant_result") or [None])[0]
    if (
        not (body.get("result") or {}).get("result")
        or not isinstance(word, str)
        or not re.fullmatch(r"[0-9a-f]{64}", word)
    ):
        raise ValueError("TronGrid 沒有回合約結果")
    return int(word, 16) != 0


def _problem_en(exc: Exception) -> str:
    if isinstance(exc, httpx.TimeoutException):
        return "node timed out"
    if isinstance(exc, httpx.HTTPStatusError):
        return f"node returned HTTP {exc.response.status_code}"
    if isinstance(exc, httpx.HTTPError):
        return "could not reach node"
    return _VALUE_ERROR_EN.get(str(exc), str(exc)[:80])


_VALUE_ERROR_EN = {
    "TronGrid 限流": "TronGrid rate limit",
    "TronGrid 沒有回合約結果": "TronGrid returned no contract result",
    "節點回傳錯誤": "node returned an error",
    "節點沒有回合約結果": "node returned no contract result",
}


def _problem(exc: Exception) -> str:
    if isinstance(exc, httpx.TimeoutException):
        return "節點逾時未回應"
    if isinstance(exc, httpx.HTTPStatusError):
        return f"節點回應 HTTP {exc.response.status_code}"
    if isinstance(exc, httpx.HTTPError):
        return "連不上節點"
    return str(exc)[:80]


# ── Ethereum 穩定幣凍結 ──────────────────────────────────────────────────────


def _eth_call(client: httpx.Client, rpc: str, to: str, data: str) -> bool:
    res = client.post(
        rpc,
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "eth_call",
            "params": [{"to": to, "data": data}, "latest"],
        },
        headers={"User-Agent": USER_AGENT},
        timeout=HTTP_TIMEOUT,
    )
    res.raise_for_status()
    body = res.json()
    if body.get("error"):
        raise ValueError("節點回傳錯誤")
    result = body.get("result")
    if not isinstance(result, str) or not re.fullmatch(r"0x[0-9a-fA-F]{64}", result):
        raise ValueError("節點沒有回合約結果")
    return int(result, 16) != 0


def _read_eth_issuer(address: str, issuer: dict[str, str], client: httpx.Client) -> dict[str, Any]:
    """兩個公開節點都要讀，答案一致才採信（「已凍結」與「未凍結」一視同仁）。

    任一節點讀不到或兩個節點答案不同，一律回 blacklisted=None（無法確認），不猜。
    """
    data = issuer["selector"] + address[2:].lower().rjust(64, "0")
    out = {k: issuer[k] for k in ("token", "issuer", "contract", "fn")} | {
        "chain": "Ethereum",
        "read_at": _now(),
    }
    answers: list[tuple[str, bool]] = []
    problems: list[tuple[str, str]] = []
    for rpc in ETH_RPCS:
        host = httpx.URL(rpc).host
        try:
            answers.append((host, _eth_call(client, rpc, issuer["contract"], data)))
        except (httpx.HTTPError, ValueError) as exc:
            problems.append((f"{host}：{_problem(exc)}", f"{host}: {_problem_en(exc)}"))
    hosts = [host for host, _ in answers]
    if len(answers) == len(ETH_RPCS) and len({listed for _, listed in answers}) == 1:
        return out | {
            "blacklisted": answers[0][1],
            "problem": None,
            "problem_en": None,
            "source": "、".join(hosts),
        }
    if len(answers) == len(ETH_RPCS):
        frozen = [host for host, listed in answers if listed]
        clear = [host for host, listed in answers if not listed]
        return out | {
            "blacklisted": None,
            "problem": (
                f"兩個節點答案不一致（{'、'.join(clear)} 說未凍結、"
                f"{'、'.join(frozen)} 說已凍結）"
            ),
            "problem_en": (
                f"the two nodes disagree ({', '.join(clear)} says not frozen, "
                f"{', '.join(frozen)} says frozen)"
            ),
            "source": "、".join(hosts),
        }
    if answers:
        host, listed = answers[0]
        said_zh, said_en = ("已凍結", "frozen") if listed else ("未凍結", "not frozen")
        return out | {
            "blacklisted": None,
            "problem": f"只有 {host} 回答{said_zh}、沒有第二個節點確認（{problems[0][0]}）",
            "problem_en": (
                f"only {host} answered ({said_en}); no second node confirmed it ({problems[0][1]})"
            ),
            "source": host,
        }
    return out | {
        "blacklisted": None,
        "problem": "；".join(zh for zh, _ in problems) or "沒有節點回應",
        "problem_en": "; ".join(en for _, en in problems) or "no node responded",
        "source": "",
    }


def read_eth_freezes(address: str, client: httpx.Client) -> list[dict[str, Any]]:
    with ThreadPoolExecutor(max_workers=5) as pool:
        return list(pool.map(lambda issuer: _read_eth_issuer(address, issuer, client), ETH_ISSUERS))


# ── 對外入口 ─────────────────────────────────────────────────────────────────


def check_facts(address: str, chain: str) -> dict[str, Any]:
    """名單與凍結事實。chain 為 'tron' 或 'evm'。"""
    with httpx.Client() as client:
        if chain == "tron":
            freezes = [read_tron_usdt_blacklisted(address, client)]
            event = freeze_event_lookup(address)
        else:
            freezes = read_eth_freezes(address, client)
            event = None
    ofac = ofac_lookup(address)
    return {
        "ofac": ofac,
        "freezes": freezes,
        "freeze_event": event,
        "any_hit": ofac["hit"] or any(f["blacklisted"] for f in freezes),
    }
