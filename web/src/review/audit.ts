import type { Decision } from '../api/types'

/**
 * 人工確認＋稽核紀錄：純函式（不碰 DOM、不碰 localStorage），頁面與測試共用。
 *
 * 系統只給處置建議；這裡記的是「人」對每筆判定做了什麼。三條規則：
 * 1. 系統判定暫緩（block）時不能放行；
 * 2. 系統判定加強審查（review）時，放行必須填理由；
 * 3. 每個人工動作寫一列稽核紀錄。
 */

/** 人工動作：對齊三級處置（放行／加強審查／暫緩）再加上申報 */
export type ReviewAction = 'release' | 'hold' | 'request_info' | 'report'

export const REVIEW_ACTIONS: ReviewAction[] = ['release', 'hold', 'request_info', 'report']

export const ACTION_ZH: Record<ReviewAction, string> = {
  release: '核定放行',
  hold: '維持暫緩',
  request_info: '退回補件',
  report: '核定申報（STR）',
}

export const ACTION_EN: Record<ReviewAction, string> = {
  release: 'Approve release',
  hold: 'Keep on hold',
  request_info: 'Request more information',
  report: 'Approve STR filing',
}

export interface ReviewInput {
  action: ReviewAction
  /** 系統最終處置（規則引擎或被模型升級後） */
  systemDecision: Decision
  reason: string
  operator: string
}

export type BlockCode = 'block_no_release' | 'review_needs_reason' | 'operator_required'

export interface ActionCheck {
  allowed: boolean
  /** 不允許的原因（可能不只一條）；allowed 時為空陣列 */
  blocked: BlockCode[]
}

export const BLOCK_ZH: Record<BlockCode, string> = {
  block_no_release: '系統判定為暫緩出金，這裡不能直接放行；請維持暫緩、退回補件或核定申報。',
  review_needs_reason: '系統判定為加強審查，放行前必須寫下理由。',
  operator_required: '請先填操作者名稱，稽核紀錄要記下是誰做的決定。',
}

export const BLOCK_EN: Record<BlockCode, string> = {
  block_no_release: 'The system decision is Hold, so it cannot be released from here. Keep it on hold, request more information, or approve an STR filing.',
  review_needs_reason: 'The system decision is Enhanced review: write down a reason before releasing.',
  operator_required: 'Enter an operator name first; the audit log records who made the call.',
}

/** 規則 1、2（加上操作者必填）：回傳這個動作現在能不能做、為什麼不能 */
export function checkAction({ action, systemDecision, reason, operator }: ReviewInput): ActionCheck {
  const blocked: BlockCode[] = []
  if (action === 'release' && systemDecision === 'block') blocked.push('block_no_release')
  if (action === 'release' && systemDecision === 'review' && reason.trim() === '') blocked.push('review_needs_reason')
  if (operator.trim() === '') blocked.push('operator_required')
  return { allowed: blocked.length === 0, blocked }
}

export interface AuditEntry {
  id: string
  /** ISO 8601（UTC） */
  at: string
  scenarioId: number | null
  scenarioTitle: string
  target: string
  amountUsdt: number
  systemDecision: Decision
  riskScore: number
  modelScore: number | null
  action: ReviewAction
  reason: string
  operator: string
  /** 只有 report 動作有：核定後 2 個營業日的期限（ISO 8601） */
  strDeadline: string | null
}

export interface CaseContext {
  scenarioId: number | null
  scenarioTitle: string
  target: string
  amountUsdt: number
  systemDecision: Decision
  riskScore: number
  modelScore: number | null
}

/**
 * 規則 3：每個動作產生一列紀錄。規則不允許時丟錯，不寫紀錄
 * （畫面上按鈕已停用，這裡是第二道防線）。
 */
export function recordAction(
  log: AuditEntry[],
  context: CaseContext,
  input: { action: ReviewAction; reason: string; operator: string },
  now: Date,
): AuditEntry[] {
  const check = checkAction({ ...input, systemDecision: context.systemDecision })
  if (!check.allowed) throw new Error(`action not allowed: ${check.blocked.join(',')}`)
  const entry: AuditEntry = {
    id: `${now.getTime().toString(36)}-${log.length + 1}`,
    at: now.toISOString(),
    ...context,
    action: input.action,
    reason: input.reason.trim(),
    operator: input.operator.trim(),
    strDeadline: input.action === 'report' ? strDeadline(now).toISOString() : null,
  }
  return [...log, entry]
}

/**
 * STR 申報期限：核定後 2 個營業日（以本機時區計算，跳過週六日，未扣國定假日）。
 * 核定當天不算；期限為第 2 個營業日的 23:59:59.999。
 */
export function addBusinessDays(from: Date, days: number): Date {
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  let left = days
  while (left > 0) {
    date.setDate(date.getDate() + 1)
    const weekday = date.getDay()
    if (weekday !== 0 && weekday !== 6) left -= 1
  }
  return date
}

export const STR_BUSINESS_DAYS = 2

export function strDeadline(approvedAt: Date): Date {
  const day = addBusinessDays(approvedAt, STR_BUSINESS_DAYS)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999)
}

/** 剩餘時間（毫秒拆成天／小時／分）；已過期時 overdue 為 true */
export function remaining(now: Date, deadline: Date): { overdue: boolean; days: number; hours: number; minutes: number } {
  const ms = deadline.getTime() - now.getTime()
  const abs = Math.abs(ms)
  const minutesTotal = Math.floor(abs / 60_000)
  return {
    overdue: ms < 0,
    days: Math.floor(minutesTotal / 1_440),
    hours: Math.floor((minutesTotal % 1_440) / 60),
    minutes: minutesTotal % 60,
  }
}

/** 某個地址最近一次「核定申報」的紀錄（顯示倒數用） */
export function latestReport(log: AuditEntry[], target: string): AuditEntry | null {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    if (log[i].target === target && log[i].action === 'report') return log[i]
  }
  return null
}

const DECISION_LABEL_ZH: Record<Decision, string> = { block: '暫緩出金', review: '加強審查', pass: '放行' }
const DECISION_LABEL_EN: Record<Decision, string> = { block: 'Hold', review: 'Enhanced review', pass: 'Release' }

/** CSV 欄位跳脫（RFC 4180）：含逗號、雙引號、換行時整欄加雙引號，內部雙引號重複一次 */
export function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * 稽核表 → CSV 文字。開頭加 UTF-8 BOM（\uFEFF），Excel 直接開才不會中文亂碼；
 * 換行用 \r\n（RFC 4180）。
 */
export function toCsv(log: AuditEntry[], lang: 'zh' | 'en' = 'zh'): string {
  const zh = lang === 'zh'
  const header = zh
    ? ['時間（UTC）', '情境', '地址', '申請金額（USDT）', '系統判定', '綜合分數', 'GNN 分數', '人工動作', '理由', '操作者', '申報期限（UTC）']
    : ['Time (UTC)', 'Scenario', 'Address', 'Amount (USDT)', 'System decision', 'Combined score', 'GNN score', 'Action', 'Reason', 'Operator', 'Filing deadline (UTC)']
  const rows = log.map((entry) => [
    entry.at,
    entry.scenarioId === null ? entry.scenarioTitle : `${String(entry.scenarioId).padStart(2, '0')} ${entry.scenarioTitle}`,
    entry.target,
    entry.amountUsdt,
    (zh ? DECISION_LABEL_ZH : DECISION_LABEL_EN)[entry.systemDecision],
    entry.riskScore.toFixed(2),
    entry.modelScore === null ? null : entry.modelScore.toFixed(2),
    (zh ? ACTION_ZH : ACTION_EN)[entry.action],
    entry.reason,
    entry.operator,
    entry.strDeadline,
  ])
  return '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** localStorage 讀寫（壞資料或被封鎖時回空陣列，不讓頁面掛掉） */
export const AUDIT_STORAGE_KEY = 'chainlens.audit.v1'
export const OPERATOR_STORAGE_KEY = 'chainlens.operator'

export function parseLog(raw: string | null): AuditEntry[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as AuditEntry[]).filter((e) => e && typeof e.at === 'string' && typeof e.action === 'string') : []
  } catch {
    return []
  }
}
