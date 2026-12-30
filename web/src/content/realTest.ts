/**
 * 真實地址實測（2026-12-22）的原始計數，是研究頁、查任意地址頁與出金審查頁共用的唯一出處。
 *
 * 計數來自 research/real_labels_2026-12-22/baseline.py 的輸出（「不給分」與「0.8 混淆」兩行），
 * 與 README〈真實地址實測〉一致。百分比與信賴區間一律由下面的函式從計數算出，不在畫面上手打；
 * 換一批地址重測時只改這裡的計數。
 */
export const REAL_TEST = {
  /** 實測日期（README 段落標題）；觀察截點落在 2026-06-16～12-12 */
  date: '2026-12-22',
  /** 行為相似度的判斷門檻；看過這批樣本後才定 */
  threshold: 0.8,
  /** 排除當機與金額異常後的地址數，以及其中因最近 200 筆已滿而不給分的數量 */
  usable: 214,
  noScore: 98,
  /** 給分的低頻地址，以 0.8 為界的混淆矩陣 */
  frozenFlagged: 61,
  frozenMissed: 20,
  ordinaryFlagged: 5,
  ordinaryClear: 30,
  /** 本頁出金審查用的兩個引擎在同一批真實地址（214 個）上的 AUC；用修正前版本 70448a1 量測 */
  ruleAuc: 0.37,
  gnnAuc: 0.59,
  scriptsUrl: 'https://github.com/zuemen/ChainLens/tree/main/research/real_labels_2026-12-22',
} as const

/** 四捨五入成整數百分比 */
export function percent(numerator: number, denominator: number): number {
  return Math.round((100 * numerator) / denominator)
}

/** Wilson 95% 區間（整數百分比）。研究頁「誤報 95% 區間 6–29%」就是這個算法 */
export function wilsonPercent(k: number, n: number, z = 1.96): [number, number] {
  const p = k / n
  const denom = 1 + (z * z) / n
  const centre = p + (z * z) / (2 * n)
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  // k = 0 時下界算出 -0；加 0 統一成 0
  return [Math.max(0, Math.round((100 * (centre - half)) / denom)) + 0, Math.min(100, Math.round((100 * (centre + half)) / denom))]
}

const frozen = REAL_TEST.frozenFlagged + REAL_TEST.frozenMissed
const ordinary = REAL_TEST.ordinaryFlagged + REAL_TEST.ordinaryClear

/** 畫面用的衍生數字（全部由上面的計數算出） */
export const REAL_RATES = {
  sample: frozen + ordinary,
  frozen,
  ordinary,
  hit: percent(REAL_TEST.frozenFlagged, frozen),
  miss: percent(REAL_TEST.frozenMissed, frozen),
  missInterval: wilsonPercent(REAL_TEST.frozenMissed, frozen),
  falseAlarm: percent(REAL_TEST.ordinaryFlagged, ordinary),
  falseAlarmInterval: wilsonPercent(REAL_TEST.ordinaryFlagged, ordinary),
  noScore: percent(REAL_TEST.noScore, REAL_TEST.usable),
  /** 一般地址每幾個有 1 個也超過門檻（35 / 5 = 7） */
  falseAlarmOneIn: Math.round(ordinary / REAL_TEST.ordinaryFlagged),
}
