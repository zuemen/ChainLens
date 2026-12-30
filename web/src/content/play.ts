import type { Decision } from '../api/types'
import { SCENARIOS_FALLBACK } from './scenarios'

/**
 * 攤位「3 步試玩」：情境一 → 情境七 → 情境四。
 * 揭曉時的分數一律以 POST /screen 即時回傳為準；這裡的 offline 只在 API 連不上時使用，
 * 數值取自本機 API 實測（2026-12-17；綜合分數 2026-12-30 改為金額加權後的值，與 tests/test_amount_weight.py 一致），畫面會標示「離線快照」。
 */
export interface PlayStep {
  scenarioId: number
  /** 揭曉後的一句話：為什麼是這個處置 */
  takeaway_zh: string
  takeaway_en: string
  offline: {
    risk_score: number
    model_score: number
    decision: Decision
    decision_zh: string
    decision_en: string
    model_escalated: boolean
  }
}

export const PLAY_STEPS: PlayStep[] = [
  {
    scenarioId: 1,
    takeaway_zh:
      '收款地址本身乾淨、不在黑名單，但往上追 2 階就碰到詐團的集資主錢包。只比對名單會直接放行，鏈鏡追溯上游所以暫緩。',
    takeaway_en:
      "The receiving address is clean and on no blacklist, but two hops upstream sits the fraud ring's collection wallet. A list check alone would release it; ChainLens traces upstream, so it holds.",
    offline: {
      risk_score: 0.83,
      model_score: 0.99,
      decision: 'block',
      decision_zh: '暫緩出金並啟動人工審查',
      decision_en: 'Hold withdrawal and start manual review',
      model_escalated: false,
    },
  },
  {
    scenarioId: 7,
    takeaway_zh:
      '快進快出、金額原封不動往下傳，沒有任何寫好的規則命中（規則只有 0.21）。GNN 模型從結構認出它像洗錢中繼（0.98），把「放行」升為「加強審查」，交給人判斷。',
    takeaway_en:
      'Funds come in and go straight out, almost untouched, and no written rule fires (the rules score only 0.21). The GNN model recognises the structure of a laundering relay (0.98) and escalates "release" to "enhanced review" for a person to judge.',
    offline: {
      risk_score: 0.21,
      model_score: 0.98,
      decision: 'review',
      decision_zh: '加強審查（EDD）——由 GNN 模型加註',
      decision_en: 'Enhanced due diligence (EDD) — flagged by the GNN model',
      model_escalated: true,
    },
  },
  {
    scenarioId: 4,
    takeaway_zh:
      '這是被害人：錢是從他身上流向詐團，不是從詐團流進來。鏈鏡只追「上游資金來源」，所以被害人不會被連坐，照常放行。',
    takeaway_en:
      "This is a victim: the money flowed from them to the fraud ring, not the other way. ChainLens only traces upstream sources of funds, so the victim isn't penalised and the withdrawal is released.",
    offline: {
      risk_score: 0.29,
      model_score: 0.08,
      decision: 'pass',
      decision_zh: '予以放行',
      decision_en: 'Release',
      model_escalated: false,
    },
  },
]

export function scenarioOf(step: PlayStep) {
  return SCENARIOS_FALLBACK.find((item) => item.id === step.scenarioId) ?? SCENARIOS_FALLBACK[0]
}

/** 二選一的猜測：放行 vs 不該直接放行（暫緩或加強審查都算） */
export type Guess = 'pass' | 'hold'

export function guessIsRight(guess: Guess, decision: Decision): boolean {
  return guess === 'pass' ? decision === 'pass' : decision !== 'pass'
}

/** 使用者貼進來的地址大概是哪條鏈；只看格式、不連網、不判斷風險 */
export type ChainGuess = 'demo' | 'tron' | 'evm' | 'btc' | 'unknown' | 'empty'

const TRON = /^T[1-9A-HJ-NP-Za-km-z]{33}$/
const EVM = /^0x[0-9a-fA-F]{40}$/
const BTC = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/

export function detectChain(raw: string): ChainGuess {
  const value = raw.trim()
  if (!value) return 'empty'
  if (SCENARIOS_FALLBACK.some((item) => item.target.toLowerCase() === value.toLowerCase())) return 'demo'
  if (TRON.test(value)) return 'tron'
  if (EVM.test(value)) return 'evm'
  if (BTC.test(value)) return 'btc'
  return 'unknown'
}

/** 對真實地址的友善說明：TRON／以太坊導去「查任意地址」，其他鏈說明不支援 */
type NoteText = { title: string; body: string }
export const CHAIN_NOTE: Record<Exclude<ChainGuess, 'demo' | 'empty'>, { zh: NoteText; en: NoteText }> = {
  tron: {
    zh: {
      title: '這是 TRON 地址——可以查',
      body:
        '「查任意地址」會比對 OFAC 制裁名單與 Tether 凍結狀態（附來源與日期），並即時抓這個地址與最多 8 個對手方的 USDT 進出轉帳，跑規則引擎與 GNN 模型看結構訊號。結構訊號是研究原型，不是對地址的指控。',
    },
    en: {
      title: 'This is a TRON address — it can be checked',
      body:
        'Check address matches it against the OFAC sanctions list and Tether freeze status (with sources and dates), fetches live USDT transfers in and out of the address and up to 8 counterparties, and runs the rule engine and GNN model for structural signals. Structural signals come from a research prototype and are not an accusation.',
    },
  },
  evm: {
    zh: {
      title: '這是以太坊地址——可以查名單與凍結',
      body: '「查任意地址」會比對 OFAC 制裁名單，並即時讀 USDC、USDT 等 9 個穩定幣合約的凍結狀態。金流圖與模型目前只支援 TRON USDT。',
    },
    en: {
      title: 'This is an Ethereum address — lists and freezes can be checked',
      body: 'Check address matches it against the OFAC sanctions list and reads live freeze status from 9 stablecoin contracts including USDC and USDT. The flow graph and model support TRON USDT only for now.',
    },
  },
  btc: {
    zh: { title: '這看起來是比特幣地址——目前不支援', body: '目前可查 TRON 與以太坊地址；比特幣列在發展藍圖，尚未實作。' },
    en: {
      title: 'This looks like a Bitcoin address — not supported yet',
      body: 'TRON and Ethereum addresses can be checked; Bitcoin is on the roadmap but not built.',
    },
  },
  unknown: {
    zh: { title: '看不出這是哪條鏈的地址', body: '目前可查 TRON（T 開頭、34 字元）與以太坊（0x 開頭、42 字元）地址。' },
    en: {
      title: "Can't tell which chain this address is on",
      body: 'TRON (starts with T, 34 characters) and Ethereum (0x plus 40 hex characters) addresses can be checked.',
    },
  },
}

/** 能做／不能做：攤位與網站共用的一份說明 */
export const CAN_DO: { zh: string; en: string }[] = [
  {
    zh: '查任意 TRON／以太坊地址：比對 OFAC 制裁名單快照、讀取穩定幣發行商凍結狀態，附來源與日期',
    en: 'Check any TRON / Ethereum address: match the OFAC sanctions-list snapshot and read stablecoin issuer freeze status, with sources and dates',
  },
  {
    zh: 'TRON 地址即時抓該地址與最多 8 個對手方的 USDT（TRC-20）進出轉帳，看規則引擎與 GNN 模型的結構訊號與金流圖',
    en: 'For TRON addresses, fetch live USDT (TRC-20) transfers in and out of the address and up to 8 counterparties, and see rule-engine and GNN structural signals and the flow graph',
  },
  {
    zh: '親手跑 8 個合成劇本情境：看兩個引擎各自的分數、最後處置、證據鏈與 STR 申報草稿',
    en: 'Run the 8 synthetic scenarios yourself: both engine scores, the final decision, the evidence chain and the STR draft',
  },
  { zh: '原始碼、API 文件與測試全部公開', en: 'Source code, API docs and tests are all public' },
]

export const CANNOT_DO: { zh: string; en: string }[] = [
  {
    zh: '金流圖與模型只支援 TRON USDT（TRC-20）；以太坊目前只做名單與凍結比對，比特幣不支援',
    en: 'The flow graph and model support TRON USDT (TRC-20) only; Ethereum gets list and freeze checks only, and Bitcoin is not supported',
  },
  {
    zh: '每個地址只抓最近 200 筆轉帳、最多 8 個對手方；查不完會標示為部分結果',
    en: 'Only the latest 200 transfers per address and up to 8 counterparties are fetched; incomplete fetches are marked as partial',
  },
  {
    zh: 'GNN 模型以 240 張合成劇本圖訓練，在真實地址上的鑑別力很弱（AUC 0.59）；對真實地址只給結構訊號，不下處置結論',
    en: 'The GNN model was trained on 240 synthetic scenario graphs and separates real addresses only weakly (AUC 0.59); for real addresses it gives structural signals only, never a decision',
  },
  {
    zh: '名單未命中不代表沒有風險；目前沒有商業客戶',
    en: 'No list match does not mean no risk; there are no commercial clients yet',
  },
]
