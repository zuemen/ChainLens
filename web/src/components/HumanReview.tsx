import { useEffect, useId, useState } from 'react'
import type { Decision } from '../api/types'
import { DECISION_COLOR, DECISION_EN, DECISION_ZH } from '../content/scenarios'
import { useLang } from '../i18n'
import {
  ACTION_EN,
  ACTION_ZH,
  BLOCK_EN,
  BLOCK_ZH,
  REVIEW_ACTIONS,
  checkAction,
  remaining,
  toCsv,
  type AuditEntry,
  type CaseContext,
  type ReviewAction,
} from '../review/audit'
import { Panel } from './Panel'

/** 動作按鈕的顏色：對齊三級處置色（放行＝pass、維持暫緩／申報＝signal、補件＝review） */
const ACTION_COLOR: Record<ReviewAction, string> = {
  release: 'var(--color-pass)',
  hold: 'var(--color-signal)',
  request_info: 'var(--color-review)',
  report: 'var(--color-signal)',
}

function formatLocal(iso: string, lang: 'zh' | 'en'): string {
  return new Date(iso).toLocaleString(lang === 'en' ? 'en-GB' : 'zh-TW', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** 人工確認：法遵人員對系統判定按動作，規則不允許的按鈕停用並寫原因 */
export function HumanReview({
  context,
  operator,
  onOperatorChange,
  onRecord,
}: {
  context: CaseContext
  operator: string
  onOperatorChange: (value: string) => void
  /** 回傳寫入後的總列數 */
  onRecord: (action: ReviewAction, reason: string) => number
}) {
  const { t, lang } = useLang()
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const operatorId = useId()
  const reasonId = useId()
  const decision: Decision = context.systemDecision
  const color = DECISION_COLOR[decision]

  // 換一筆案件就清掉上一筆的理由與提示
  useEffect(() => {
    setReason('')
    setNotice(null)
  }, [context.target, context.systemDecision])

  const releaseCheck = checkAction({ action: 'release', systemDecision: decision, reason, operator })
  const releaseHints = releaseCheck.blocked.filter((code) => code !== 'operator_required')

  function act(action: ReviewAction) {
    if (!checkAction({ action, systemDecision: decision, reason, operator }).allowed) return
    const rows = onRecord(action, reason)
    setNotice(
      t(
        `已寫入稽核紀錄第 ${rows} 列：${ACTION_ZH[action]}。`,
        `Written to the audit log as row ${rows}: ${ACTION_EN[action]}.`,
      ),
    )
    setReason('')
  }

  return (
    <Panel kicker={t('人工確認', 'Human review')} title={t('法遵人員核定', 'Compliance officer sign-off')} accent={color}>
      <p className="text-sm leading-relaxed">
        {t('系統判定：', 'System decision: ')}
        <strong style={{ color }}>{(lang === 'en' ? DECISION_EN : DECISION_ZH)[decision]}</strong>
        <span className="tabular text-muted">{t(`（綜合 ${context.riskScore.toFixed(2)}）`, ` (combined ${context.riskScore.toFixed(2)})`)}</span>
        <span className="text-muted">
          {t(
            '。系統只給建議，下面的動作由人決定，每按一次就在稽核紀錄多一列。',
            '. The system only recommends; a person takes the action below, and every action adds one row to the audit log.',
          )}
        </span>
      </p>

      <div className="mt-4 grid gap-4 md:grid-cols-[14rem_1fr]">
        <label className="block" htmlFor={operatorId}>
          <span className="text-xs text-muted">{t('操作者名稱', 'Operator name')}</span>
          <input
            id={operatorId}
            type="text"
            value={operator}
            onChange={(event) => onOperatorChange(event.target.value)}
            placeholder={t('例：法遵 王小明', 'e.g. Compliance – A. Wang')}
            autoComplete="off"
            className="mt-1 w-full border p-2.5"
          />
        </label>
        <label className="block" htmlFor={reasonId}>
          <span className="text-xs text-muted">
            {decision === 'review'
              ? t('理由（加強審查要放行時必填）', 'Reason (required to release an enhanced-review case)')
              : t('理由（建議填寫）', 'Reason (recommended)')}
          </span>
          <textarea
            id={reasonId}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            placeholder={t('例：已電話確認為本人自有錢包，並取得錢包所有權證明', 'e.g. Confirmed by phone that the wallet is the customer’s own; ownership proof on file')}
            className="mt-1 w-full border p-2.5"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={t('人工動作', 'Review actions')}>
        {REVIEW_ACTIONS.map((action) => {
          const check = checkAction({ action, systemDecision: decision, reason, operator })
          return (
            <button
              key={action}
              type="button"
              onClick={() => act(action)}
              disabled={!check.allowed}
              aria-describedby={action === 'release' && releaseHints.length > 0 ? `${reasonId}-release-hint` : undefined}
              className="min-h-[44px] border-2 px-4 py-2 text-sm font-bold hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-40"
              style={{ borderColor: ACTION_COLOR[action] }}
            >
              {t(ACTION_ZH[action], ACTION_EN[action])}
            </button>
          )
        })}
      </div>

      {releaseHints.length > 0 && (
        <p id={`${reasonId}-release-hint`} className="mt-2 text-sm" style={{ color }} data-testid="release-blocked">
          {t('「核定放行」已停用：', '"Approve release" is disabled: ')}
          {releaseHints.map((code) => t(BLOCK_ZH[code], BLOCK_EN[code])).join(' ')}
        </p>
      )}
      {operator.trim() === '' && (
        <p className="mt-2 text-sm text-muted">{t(BLOCK_ZH.operator_required, BLOCK_EN.operator_required)}</p>
      )}
      <p className="mt-2 min-h-[1.25rem] text-sm" aria-live="polite">{notice}</p>
    </Panel>
  )
}

/** 稽核紀錄表：可看、可匯出 CSV、可清除（只影響這台瀏覽器） */
export function AuditLog({ log, onClear }: { log: AuditEntry[]; onClear: () => void }) {
  const { t, lang } = useLang()

  function exportCsv() {
    const csv = toCsv(log, lang)
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `chainlens_audit_${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  function clear() {
    if (window.confirm(t('清除這台瀏覽器上的全部稽核紀錄？', 'Clear every audit-log row stored in this browser?'))) onClear()
  }

  const rows = [...log].reverse()

  return (
    <Panel
      kicker={t('稽核紀錄', 'Audit log')}
      title={t(`稽核紀錄（${log.length} 列）`, `Audit log (${log.length} row${log.length === 1 ? '' : 's'})`)}
      actions={
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={exportCsv} disabled={log.length === 0} className="border border-line-strong px-3 py-1 text-sm hover:bg-surface-2 disabled:opacity-40">
            {t('匯出 CSV', 'Export CSV')}
          </button>
          <button type="button" onClick={clear} disabled={log.length === 0} className="border border-line-strong px-3 py-1 text-sm text-muted hover:bg-surface-2 disabled:opacity-40">
            {t('清除', 'Clear')}
          </button>
        </div>
      }
    >
      <p className="mb-3 border-l-4 pl-3 text-sm leading-relaxed" style={{ borderColor: 'var(--color-review)' }}>
        <strong>{t('示範：紀錄只存在這台瀏覽器。', 'Demo: the log lives only in this browser.')}</strong>
        <span className="text-muted">
          {t(
            '存在 localStorage，不會上傳；換瀏覽器或清除網站資料就不見。正式系統要寫在伺服器端、不能事後改的紀錄裡。',
            ' It is kept in localStorage and never uploaded; switching browsers or clearing site data erases it. A production system needs a server-side, append-only record.',
          )}
        </span>
      </p>
      {log.length === 0 ? (
        <p className="text-sm text-muted">{t('還沒有紀錄。在上方「人工確認」按任一動作，這裡就多一列。', 'No rows yet. Take any action under "Human review" above and a row appears here.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-left text-sm" data-testid="audit-table">
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th className="p-2 font-normal">{t('時間', 'Time')}</th>
                <th className="p-2 font-normal">{t('情境／地址', 'Scenario / address')}</th>
                <th className="p-2 font-normal">{t('系統判定', 'System')}</th>
                <th className="p-2 font-normal">{t('分數', 'Score')}</th>
                <th className="p-2 font-normal">{t('人工動作', 'Action')}</th>
                <th className="p-2 font-normal">{t('理由', 'Reason')}</th>
                <th className="p-2 font-normal">{t('操作者', 'Operator')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => (
                <tr key={entry.id} className="border-t border-line align-top">
                  <td className="tabular whitespace-nowrap p-2">{formatLocal(entry.at, lang)}</td>
                  <td className="p-2">
                    <div>{entry.scenarioId !== null && <span className="tabular text-muted">{String(entry.scenarioId).padStart(2, '0')} </span>}{entry.scenarioTitle}</div>
                    <div className="tabular text-xs text-muted">{entry.target}</div>
                  </td>
                  <td className="whitespace-nowrap p-2" style={{ color: DECISION_COLOR[entry.systemDecision] }}>
                    {(lang === 'en' ? DECISION_EN : DECISION_ZH)[entry.systemDecision]}
                  </td>
                  <td className="tabular p-2">{entry.riskScore.toFixed(2)}</td>
                  <td className="whitespace-nowrap p-2 font-bold">{t(ACTION_ZH[entry.action], ACTION_EN[entry.action])}</td>
                  <td className="whitespace-pre-wrap p-2">{entry.reason || <span className="text-muted">—</span>}</td>
                  <td className="p-2">{entry.operator}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

/** STR 申報期限：核定後 2 個營業日倒數（跳過週六日，未扣國定假日） */
export function StrDeadline({ report, tone = 'paper' }: { report: AuditEntry | null; tone?: 'paper' | 'dark' }) {
  const { t, lang } = useLang()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!report) return
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [report])
  const muted = tone === 'paper' ? 'paper-muted' : 'text-muted'

  const source = (
    <p className={`mt-2 text-xs leading-relaxed ${muted}`}>
      {t(
        '出處：《提供虛擬資產服務之事業或人員防制洗錢及打擊資恐辦法》第 12 條第 2 項第 2 款：「並於專責人員核定後立即向法務部調查局申報，核定後之申報期限不得逾二個營業日。」營業日只跳過週六日，未扣國定假日；以這台電腦的時區計算。',
        'Source: Article 12, paragraph 2, subparagraph 2 of the Regulations Governing Anti-Money Laundering and Countering the Financing of Terrorism for Enterprises or Persons Providing Virtual Asset Services — "The report shall be filed within 2 business days following such approval." Business days here skip only weekends, not public holidays, and use this computer’s time zone.',
      )}
    </p>
  )

  if (!report || !report.strDeadline) {
    return (
      <div className="mb-4 border border-current/30 p-3 text-sm" data-testid="str-deadline">
        <strong>{t('申報期限：核定後 2 個營業日', 'Filing deadline: 2 business days after approval')}</strong>
        <span className={muted}>{t('。尚未核定；在「人工確認」按「核定申報（STR）」開始倒數。', '. Not approved yet — press "Approve STR filing" under Human review to start the countdown.')}</span>
        {source}
      </div>
    )
  }
  const left = remaining(now, new Date(report.strDeadline))
  const leftText = left.overdue
    ? t(`已逾期 ${left.days} 天 ${left.hours} 小時`, `Overdue by ${left.days} d ${left.hours} h`)
    : t(`剩 ${left.days} 天 ${left.hours} 小時 ${left.minutes} 分`, `${left.days} d ${left.hours} h ${left.minutes} min left`)
  return (
    <div className="mb-4 border-2 border-current p-3 text-sm" data-testid="str-deadline">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <strong>{t('申報期限：核定後 2 個營業日', 'Filing deadline: 2 business days after approval')}</strong>
        <span className="tabular">{t('核定：', 'Approved: ')}{formatLocal(report.at, lang)}{t('（', ' (')}{report.operator}{t('）', ')')}</span>
        <span className="tabular">{t('期限：', 'Due: ')}{formatLocal(report.strDeadline, lang)}</span>
        <span className="tabular text-lg font-black" data-testid="str-countdown">{leftText}</span>
      </div>
      {source}
    </div>
  )
}
