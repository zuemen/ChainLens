"""旅行規則（Travel Rule）欄位核對：平台擔任轉出方時，出金前檢查收付款人資訊是否齊全。

依據（2026-12-30 於全國法規資料庫逐字核對）：
《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 7 條第 1 項
https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0380268&flno=7
- 本文：「虛擬資產服務商如擔任虛擬資產移轉之轉出方，應依下列規定辦理：」
- 第 3 款：「前二款轉出人及接收人之必要資訊應包括轉出人及接收人之姓名或名稱、轉出及接收
  虛擬資產之錢包資訊；移轉虛擬資產價值逾新臺幣三萬元時，並應包括下列各項資訊：」
  （一）轉出人屬自然人者：出生日期及其住所地之地址
  （二）轉出人屬法人者：官方辨識編號及其設立登記地之地址
  （三）接收人屬自然人者：其住所地之國家及城市名稱
  （四）接收人屬法人者：官方辨識編號、其設立登記地之國家及城市名稱
- 第 4 款：「虛擬資產服務商未能依前三款規定辦理時，不得執行虛擬資產之移轉。」

這裡只做欄位「有沒有填」的核對（示範用、合成資料），不驗證內容真偽，也不處理接收方為
自有錢包（非服務商）時的其他規定。
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

# 新臺幣門檻：條文寫「逾新臺幣三萬元」，所以剛好 30,000 不算
THRESHOLD_TWD = 30_000
# 匯率寫死：臺灣銀行牌告匯率，美金即期賣出 33.135（牌價最新掛牌時間 2026/12/30 19:41）
# https://rate.bot.com.tw/xrt?Lang=zh-TW 。取較高的賣出價，換算出的新臺幣較高、門檻較保守。
# 假設 1 USDT ＝ 1 美元（穩定幣與美元可能有小幅價差，這裡不處理）。
USD_TWD_RATE = 33.135
RATE_DATE = "2026-12-30"
RATE_SOURCE_ZH = "臺灣銀行牌告匯率・美金即期賣出（2026/12/30 19:41 掛牌）"
RATE_SOURCE_EN = "Bank of Taiwan board rate, USD spot selling (posted 2026/12/30 19:41)"
RATE_SOURCE_URL = "https://rate.bot.com.tw/xrt?Lang=zh-TW"
LAW_URL = "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0380268&flno=7"
LAW_ZH = "《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 7 條第 1 項第 3、4 款"
LAW_EN = (
    "Article 7(1)(iii)–(iv), Regulations Governing Anti-Money Laundering and Countering the "
    "Financing of Terrorism for Virtual Asset Service Providers (Taiwan)"
)

PartyType = Literal["natural", "legal"]


class TravelRuleInfo(BaseModel):
    """收付款人資訊（合成資料）。空字串與 None 都當作沒填。"""

    originator_type: PartyType = "natural"
    originator_name: str | None = Field(default=None, max_length=120)
    originator_wallet: str | None = Field(default=None, max_length=120)
    originator_birth_date: str | None = Field(default=None, max_length=40)
    originator_address: str | None = Field(default=None, max_length=200)
    originator_official_id: str | None = Field(default=None, max_length=60)
    originator_registered_address: str | None = Field(default=None, max_length=200)
    beneficiary_type: PartyType = "natural"
    beneficiary_name: str | None = Field(default=None, max_length=120)
    beneficiary_wallet: str | None = Field(default=None, max_length=120)
    beneficiary_country: str | None = Field(default=None, max_length=60)
    beneficiary_city: str | None = Field(default=None, max_length=60)
    beneficiary_official_id: str | None = Field(default=None, max_length=60)


# 欄位 → （中文、英文）標籤；順序即畫面上的順序
FIELD_LABELS: dict[str, tuple[str, str]] = {
    "originator_name": ("轉出人姓名或名稱", "Originator name"),
    "originator_wallet": ("轉出錢包", "Originator wallet"),
    "beneficiary_name": ("接收人姓名或名稱", "Beneficiary name"),
    "beneficiary_wallet": ("接收錢包", "Beneficiary wallet"),
    "originator_birth_date": ("轉出人出生日期", "Originator date of birth"),
    "originator_address": ("轉出人住所地址", "Originator residential address"),
    "originator_official_id": ("轉出人官方辨識編號", "Originator official ID"),
    "originator_registered_address": ("轉出人設立登記地址", "Originator registered address"),
    "beneficiary_country": ("接收人所在國家", "Beneficiary country"),
    "beneficiary_city": ("接收人所在城市", "Beneficiary city"),
    "beneficiary_official_id": ("接收人官方辨識編號", "Beneficiary official ID"),
}

BASIC_FIELDS = ("originator_name", "originator_wallet", "beneficiary_name", "beneficiary_wallet")


def amount_twd(amount_usdt: float) -> float:
    """USDT 換算新臺幣（寫死匯率，見 USD_TWD_RATE）。"""
    return amount_usdt * USD_TWD_RATE


def required_fields(info: TravelRuleInfo, amount_usdt: float) -> list[str]:
    """這筆移轉依第 3 款要填哪些欄位。"""
    fields = list(BASIC_FIELDS)
    if amount_twd(amount_usdt) > THRESHOLD_TWD:
        if info.originator_type == "natural":
            fields += ["originator_birth_date", "originator_address"]
        else:
            fields += ["originator_official_id", "originator_registered_address"]
        if info.beneficiary_type == "natural":
            fields += ["beneficiary_country", "beneficiary_city"]
        else:
            fields += ["beneficiary_official_id", "beneficiary_country", "beneficiary_city"]
    return fields


def _filled(value: Any) -> bool:
    return value is not None and str(value).strip() != ""


def check_travel_rule(info: TravelRuleInfo, amount_usdt: float) -> dict[str, Any]:
    """核對欄位，缺任何一項就 blocked=True（第 4 款：不得執行移轉）。"""
    twd = amount_twd(amount_usdt)
    over = twd > THRESHOLD_TWD
    required = required_fields(info, amount_usdt)
    data = info.model_dump()
    missing = [f for f in required if not _filled(data.get(f))]
    blocked = bool(missing)
    missing_zh = "、".join(FIELD_LABELS[f][0] for f in missing)
    missing_en = ", ".join(FIELD_LABELS[f][1] for f in missing)
    tier_zh = (
        f"約新臺幣 {twd:,.0f} 元，逾 3 萬元，須附出生日期／地址或官方編號等加強資訊"
        if over
        else f"約新臺幣 {twd:,.0f} 元，未逾 3 萬元，只需姓名或名稱與錢包資訊"
    )
    tier_en = (
        f"about NT${twd:,.0f}, over NT$30,000, so the extended fields are required"
        if over
        else f"about NT${twd:,.0f}, not over NT$30,000, so only names and wallets are required"
    )
    if blocked:
        reason_zh = (
            f"旅行規則必要資訊缺漏（{missing_zh}），依{LAW_ZH}，未能依規定辦理時不得執行移轉。"
            f"這筆{tier_zh}。"
        )
        reason_en = (
            f"Travel-rule information is missing ({missing_en}). Under {LAW_EN}, the transfer "
            f"must not be executed until it is complete. This transfer is {tier_en}."
        )
    else:
        reason_zh = f"旅行規則必要資訊齊全（{len(required)} 項）。這筆{tier_zh}。"
        reason_en = (
            f"All {len(required)} required travel-rule fields are present. "
            f"This transfer is {tier_en}."
        )
    return {
        "blocked": blocked,
        "amount_twd": round(twd),
        "threshold_twd": THRESHOLD_TWD,
        "over_threshold": over,
        "required": required,
        "missing": missing,
        "fields": [
            {
                "key": f,
                "label_zh": FIELD_LABELS[f][0],
                "label_en": FIELD_LABELS[f][1],
                "value": data.get(f) or "",
                "ok": f not in missing,
            }
            for f in required
        ],
        "reason_zh": reason_zh,
        "reason_en": reason_en,
        "rate": USD_TWD_RATE,
        "rate_date": RATE_DATE,
        "rate_source_zh": RATE_SOURCE_ZH,
        "rate_source_en": RATE_SOURCE_EN,
        "rate_source_url": RATE_SOURCE_URL,
        "law_zh": LAW_ZH,
        "law_en": LAW_EN,
        "law_url": LAW_URL,
    }
