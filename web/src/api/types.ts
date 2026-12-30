export type RiskLabel = 'high' | 'medium' | 'low'
export type Decision = 'block' | 'review' | 'pass'

export interface GraphNode {
  id: string
  role: string
  role_zh: string
  /** 以下 *_en 為英文版；舊版 API 不帶，前端退回中文 */
  role_en?: string
  score: number
  label: RiskLabel
  is_motif_center: boolean
  pagerank: number
  narrative_zh: string
  narrative_en?: string
}

export interface GraphEdge {
  source: string
  target: string
  amount: number
  timestamp: number | null
}

export interface GraphMeta {
  /** 實際回傳（可能已截斷）的節點數 */
  node_count: number
  /** 截斷前的原始節點數 */
  total_node_count: number
  edge_count: number
  /** 超過 300 節點上限而截斷；前端必須告知使用者 */
  truncated: boolean
  story_zh: string | null
  story_en?: string | null
  degraded: boolean
}

export interface GraphPayload {
  nodes: GraphNode[]
  edges: GraphEdge[]
  meta: GraphMeta
}

export interface MotifHit {
  motif: string
  center: string
  nodes: string[]
  description_zh: string
  description_en?: string
}

export interface Evidence {
  score: number
  label: RiskLabel
  top_features: string[]
  centrality_percentile: Record<string, number>
  community_risk_ratio: number
  motif_hits: MotifHit[]
  narrative_zh: string
  narrative_en?: string
}

export interface Association {
  risky_node: string
  distance: number
  path: string[]
  motifs: string[]
}

/** GNN 模型（第二引擎，GraphSAGE）的意見：只能把「放行」升為「加強審查」，不能單獨暫緩、不能降級 */
export interface ModelOpinion {
  /** 洗錢基礎設施機率 0～1 */
  score: number
  level: RiskLabel
  /** 模型看到的結構事實（白話） */
  facts_zh: string[]
  facts_en?: string[]
  narrative_zh: string
  narrative_en?: string
}

/** 反事實：拿掉實體標註再算一次，讓誤報有多嚴重看得見（只有情境 8 非 null） */
export interface Counterfactual {
  label_zh: string
  label_en?: string
  risk_score: number
  decision: Decision
  decision_zh: string
  decision_en?: string
  /** 同一批被連坐的用戶數 */
  affected_nodes: number
}

export interface ScreenResult {
  target: string
  amount_usdt: number
  /** 綜合風險分數＝結構分數依申請金額加權後（只加不減、最多 +15%） */
  risk_score: number
  /** 金額加權前：1 −（1 − 自身）×（1 − 關聯）。舊版 API 沒有此欄位 */
  structural_score?: number
  /** 申請金額的對數係數 0～1（1,000 USDT 以下 0、100 萬 USDT 以上 1） */
  amount_factor?: number
  /** 金額加權加了多少分（risk_score − structural_score） */
  amount_uplift?: number
  self_score: number
  association_score: number
  /** 最終處置（規則引擎結論，或被模型升級後的結論） */
  decision: Decision
  decision_zh: string
  decision_en?: string
  /** 規則引擎單獨的結論 */
  rule_decision: Decision
  model: ModelOpinion | null
  /** true 時 decision 為 review、decision_zh 帶「——由 GNN 模型加註」 */
  model_escalated: boolean
  counterfactual: Counterfactual | null
  narrative_zh: string
  narrative_en?: string
  associations: Association[]
  evidence: Evidence | null
  str_draft_zh: string | null
  str_draft_en?: string | null
  /** 目標不在圖中時後端才會帶這個鍵，正常路徑完全沒有此欄位 */
  insufficient_data?: true
  /** 旅行規則欄位核對；缺漏時 decision 會被改成 block（分數不變）。舊版 API 沒有 */
  travel_rule?: TravelRuleResult | null
  travel_rule_blocked?: boolean
  /** 警方通報地址監控：只標示命中，不改處置。舊版 API 沒有 */
  watchlist?: WatchlistResult | null
  graph: GraphPayload
  highlight_path: string[]
}

/** GET /scenarios 的每一筆 */
/** 旅行規則收付款人資訊（合成資料；欄位與後端 chainlens/compliance/travel_rule.py 相同） */
export interface TravelRuleInfo {
  originator_type: 'natural' | 'legal'
  originator_name?: string | null
  originator_wallet?: string | null
  originator_birth_date?: string | null
  originator_address?: string | null
  originator_official_id?: string | null
  originator_registered_address?: string | null
  beneficiary_type: 'natural' | 'legal'
  beneficiary_name?: string | null
  beneficiary_wallet?: string | null
  beneficiary_country?: string | null
  beneficiary_city?: string | null
  beneficiary_official_id?: string | null
}

export interface TravelRuleResult {
  blocked: boolean
  amount_twd: number
  threshold_twd: number
  over_threshold: boolean
  required: string[]
  missing: string[]
  fields: { key: string; label_zh: string; label_en: string; value: string; ok: boolean }[]
  reason_zh: string
  reason_en: string
  rate: number
  rate_date: string
  rate_source_zh: string
  rate_source_en: string
  rate_source_url: string
  law_zh: string
  law_en: string
  law_url: string
}

/** 警方通報地址監控（合成清單；虛擬資產服務法第 43 條第 4 項，已公布、尚未施行） */
export interface WatchlistResult {
  target_hit: boolean
  hits: { address: string; report_id: string; reported_at: string; reason_zh?: string; reason_en?: string; distance: number; path: string[] }[]
  max_hops: number
  list_size: number
  summary_zh: string
  summary_en: string
  note_zh: string
  note_en: string
  law_zh: string
  law_en: string
  law_url: string
  status_zh: string
  status_en: string
}

export interface Scenario {
  id: number
  target: string
  title_zh: string
  summary_zh: string
  pain_zh: string
  title_en?: string
  summary_en?: string
  pain_en?: string
  amount_usdt: number
  expect: Decision
  /** 情境內建的收付款人資訊（合成）；舊版 API 沒有 */
  travel_rule?: TravelRuleInfo
}

export interface SnaRow {
  node: string
  in_degree: number
  out_degree: number
  pagerank: number
  kcore: number
  betweenness: number
  score: number
}

export interface WorkbenchPayload extends GraphPayload {
  sna: SnaRow[]
}

/** POST /lookup：任意真實地址的事實比對＋（TRON）結構訊號 */
export interface FreezeRead {
  token: string
  issuer?: string
  chain: string
  contract?: string
  fn?: string
  /** true 已凍結、false 未凍結、null 無法讀取（不是「未凍結」） */
  blacklisted: boolean | null
  problem: string | null
  problem_en?: string | null
  source?: string
  read_at?: string
}

export interface OfacFact {
  hit: boolean
  lists: string[]
  name_zh: string
  name_en?: string
  /** 0xB10C 擷取版的 commit 日期（不是 OFAC 官方名單發布日） */
  list_date: string
  downloaded_at: string
  official_source: string
  extracted_by: string
  unique_addresses: number
  note_zh: string
  note_en?: string
}

export interface FreezeEventFact {
  found: boolean
  event: 'AddedBlackList' | 'RemovedBlackList' | null
  block: number | null
  block_time: string | null
  tx: string | null
  tronscan: string | null
  window_from_block: number
  window_to_block: number
  fetched_at: string
  source: string
}

export interface LookupModel {
  available: boolean
  reason_zh?: string
  reason_en?: string
  retryable?: boolean
  rule_score?: number
  self_score?: number
  association_score?: number
  gnn_score?: number | null
  behaviour_score?: number | null
  gnn_facts_zh?: string[]
  gnn_facts_en?: string[]
  signals_zh?: string[]
  signals_en?: string[]
  associations?: { node: string; distance: number; motifs_zh: string[]; motifs_en?: string[]; path: string[] }[]
  graph?: GraphPayload
  highlight_path?: string[]
  partial?: boolean
  partial_zh?: string | null
  partial_en?: string | null
  transfer_note_zh?: string
  transfer_note_en?: string
  caveat_zh?: string
  caveat_en?: string
}

export interface LookupResult {
  address: string
  chain: 'tron' | 'evm'
  chain_zh: string
  checked_at: string
  elapsed_seconds: number
  cached: boolean
  facts: {
    ofac: OfacFact
    freezes: FreezeRead[]
    freeze_event: FreezeEventFact | null
    any_hit: boolean
  }
  model: LookupModel
  decision_note_zh: string
  decision_note_en?: string
}
