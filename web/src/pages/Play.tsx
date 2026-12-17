import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { postScreen } from '../api/client'
import type { Decision } from '../api/types'
import { Panel } from '../components/Panel'
import { AddressChecker, ScopeList } from '../components/ScopeNote'
import { PLAY_STEPS, guessIsRight, scenarioOf, type Guess } from '../content/play'
import { DECISION_COLOR } from '../content/scenarios'
import { useLang } from '../i18n'

interface Reveal {
  guess: Guess
  risk_score: number
  model_score: number | null
  decision: Decision
  decision_zh: string
  decision_en?: string
  model_escalated: boolean
  offline: boolean
}

function stepFromParam(raw: string | null): number {
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= PLAY_STEPS.length ? n - 1 : 0
}

export default function Play() {
  const { t } = useLang()
  const [searchParams] = useSearchParams()
  const [index, setIndex] = useState(() => stepFromParam(searchParams.get('step')))
  const [reveals, setReveals] = useState<(Reveal | null)[]>(() => PLAY_STEPS.map(() => null))
  const [loading, setLoading] = useState(false)

  const step = PLAY_STEPS[index]
  const scenario = scenarioOf(step)
  const reveal = reveals[index]
  const done = reveals.filter((item): item is Reveal => item !== null)
  const correct = done.filter((item) => guessIsRight(item.guess, item.decision)).length
  const allDone = done.length === PLAY_STEPS.length

  async function answer(guess: Guess) {
    setLoading(true)
    let next: Reveal
    try {
      const result = await postScreen(scenario.target, scenario.amount_usdt)
      next = {
        guess,
        risk_score: result.risk_score,
        model_score: result.model?.score ?? null,
        decision: result.decision,
        decision_zh: result.decision_zh,
        decision_en: result.decision_en,
        model_escalated: result.model_escalated,
        offline: false,
      }
    } catch {
      // 現場網路不穩時不讓試玩卡住：改用內建快照，並明確標示
      next = { guess, ...step.offline, offline: true }
    }
    setReveals((prev) => prev.map((item, i) => (i === index ? next : item)))
    setLoading(false)
  }

  function restart() {
    setReveals(PLAY_STEPS.map(() => null))
    setIndex(0)
  }

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <div className="kicker">{t('試玩・先猜再看', 'Walkthrough · guess first, then look')}</div>
        <h1 className="mt-1 text-3xl font-black leading-tight md:text-4xl">{t('3 步試玩：你會讓這筆錢出去嗎？', 'Three steps: would you let this money out?')}</h1>
        <p className="mt-2 max-w-3xl leading-relaxed text-muted">
          {t(
            '你是交易所的法遵人員，用戶申請把 USDT 提領到一個地址。先猜該不該放行，再看鏈鏡怎麼判斷。全部是合成劇本情境，約 1 分鐘。',
            "You're a compliance officer at an exchange, and a user wants to withdraw USDT to an address. Guess whether to release it, then see how ChainLens decides. All scenarios are synthetic; it takes about a minute.",
          )}
        </p>
      </header>

      {/* 步驟列 */}
      <ol className="grid grid-cols-3 gap-2" aria-label={t('試玩步驟', 'Walkthrough steps')}>
        {PLAY_STEPS.map((item, i) => {
          const s = scenarioOf(item)
          const r = reveals[i]
          const isActive = i === index
          return (
            <li key={item.scenarioId}>
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-current={isActive ? 'step' : undefined}
                className={`w-full border p-2.5 text-left text-sm ${isActive ? 'border-signal bg-surface-2' : 'border-line bg-surface hover:bg-surface-2'}`}
              >
                <span className="tabular block text-xs text-muted">
                  {t(`第 ${i + 1} 步・情境 ${String(s.id).padStart(2, '0')}`, `Step ${i + 1} · Scenario ${String(s.id).padStart(2, '0')}`)}
                </span>
                <span className="mt-0.5 block font-bold leading-tight">{t(s.title_zh, s.title_en)}</span>
                <span className="mt-1 block text-xs" aria-live="polite">
                  {r ? (
                    guessIsRight(r.guess, r.decision) ? (
                      <span className="text-pass">{t('✓ 猜對', '✓ Right')}</span>
                    ) : (
                      <span className="text-review">{t('✗ 猜錯', '✗ Wrong')}</span>
                    )
                  ) : (
                    <span className="text-muted">{t('未作答', 'Not answered')}</span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ol>

      <Panel
        kicker={t(`第 ${index + 1} 步・情境 ${String(scenario.id).padStart(2, '0')}`, `Step ${index + 1} · Scenario ${String(scenario.id).padStart(2, '0')}`)}
        title={t(scenario.title_zh, scenario.title_en)}
        accent={reveal ? DECISION_COLOR[reveal.decision] : 'var(--color-line-strong)'}>
        <p className="leading-relaxed">{t(scenario.summary_zh, scenario.summary_en)}</p>
        <p className="tabular mt-2 text-sm text-muted">
          {t('提領目標', 'Destination')} {scenario.target}・{t('申請', 'Amount')} {scenario.amount_usdt.toLocaleString('en-US')} USDT
        </p>

        {!reveal && (
          <div className="mt-5">
            <p className="text-lg font-black">{t('你覺得該放行嗎？', 'Should it be released?')}</p>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-md">
              <button
                type="button"
                disabled={loading}
                onClick={() => answer('pass')}
                className="border-2 px-4 py-3 font-bold disabled:opacity-50"
                style={{ borderColor: 'var(--color-pass)', color: 'var(--color-pass)' }}
              >
                {t('放行', 'Release')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => answer('hold')}
                className="border-2 px-4 py-3 font-bold disabled:opacity-50"
                style={{ borderColor: 'var(--color-signal)', color: 'var(--color-signal)' }}
              >
                {t('不該直接放行', "Don't release yet")}
              </button>
            </div>
            <p className="mt-2 text-xs text-muted" aria-live="polite">
              {loading
                ? t('鏈鏡審查中…', 'ChainLens is screening…')
                : t('「不該直接放行」包含暫緩出金與加強審查。', '"Don\'t release yet" covers both a hold and enhanced review.')}
            </p>
          </div>
        )}

        {reveal && (
          <div className="mt-5 space-y-4" aria-live="polite">
            <p className={`text-2xl font-black ${guessIsRight(reveal.guess, reveal.decision) ? 'text-pass' : 'text-review'}`}>
              {guessIsRight(reveal.guess, reveal.decision)
                ? t('✓ 你猜對了', '✓ You got it')
                : t('✗ 跟鏈鏡判斷不一樣', '✗ ChainLens decided differently')}
            </p>
            <div className="grid grid-cols-3 gap-3 border-y border-line py-4">
              <div>
                <div className="text-xs text-muted">{t('規則引擎', 'Rule engine')}</div>
                <div className="big-num mt-1 text-3xl">{reveal.risk_score.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-xs" style={{ color: 'var(--color-model)' }}>{t('GNN 模型', 'GNN model')}</div>
                <div className="big-num mt-1 text-3xl" style={{ color: 'var(--color-model)' }}>
                  {reveal.model_score === null ? '—' : reveal.model_score.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs text-muted">{t('處置', 'Decision')}</div>
                <div className="mt-1 font-black leading-tight" style={{ color: DECISION_COLOR[reveal.decision] }}>
                  {t(reveal.decision_zh, reveal.decision_en)}
                </div>
              </div>
            </div>
            <p className="leading-relaxed">{t(step.takeaway_zh, step.takeaway_en)}</p>
            {reveal.offline && (
              <p className="text-xs text-review">
                {t(
                  '網路連不上分析服務，這裡顯示的是內建離線快照，非即時查詢結果。',
                  "The analysis service can't be reached, so this shows a built-in offline snapshot, not a live result.",
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              {index < PLAY_STEPS.length - 1 ? (
                <button type="button" onClick={() => setIndex(index + 1)} className="bg-signal px-5 py-2.5 font-bold text-ink hover:opacity-90">
                  {t('下一步 →', 'Next →')}
                </button>
              ) : null}
              <Link
                to={`/screening?case=${scenario.id}&auto=1`}
                className="border border-line-strong px-5 py-2.5 font-bold hover:border-text"
              >
                {t('看完整審查：金流圖、證據鏈、STR 草稿', 'Full screening: flow graph, evidence chain, STR draft')}
              </Link>
            </div>
          </div>
        )}
      </Panel>

      {allDone && (
        <Panel
          kicker={t('結果', 'Result')}
          title={t(`你猜對 ${correct} / ${PLAY_STEPS.length} 題`, `You got ${correct} of ${PLAY_STEPS.length} right`)}
          accent="var(--color-signal)"
        >
          <p className="leading-relaxed">
            {t('三題對應鏈鏡的三個重點：', 'The three steps match three ChainLens ideas: ')}
            <strong>{t('名單之外看上游', 'look upstream, beyond the lists')}</strong>
            {t('（情境一）、', ' (scenario 1), ')}
            <strong>{t('規則沒寫到的交給模型補抓', 'let the model catch what the rules miss')}</strong>
            {t('（情境七）、', ' (scenario 7), and ')}
            <strong>{t('被害人不連坐', "don't penalise victims")}</strong>
            {t('（情境四）。每個判定都附證據鏈，最後由人決定。', ' (scenario 4). Every decision comes with its evidence chain, and a person makes the final call.')}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to="/screening" className="bg-signal px-5 py-2.5 font-bold text-ink hover:opacity-90">
              {t('試其他 5 個情境', 'Try the other 5 scenarios')}
            </Link>
            <button type="button" onClick={restart} className="border border-line-strong px-5 py-2.5 font-bold hover:border-text">
              {t('再玩一次', 'Play again')}
            </button>
          </div>
        </Panel>
      )}

      <Panel kicker={t('能做／不能做', 'Can / can\'t')} title={t('這個 Demo 的範圍', 'What this demo covers')}>
        <ScopeList />
        <div className="mt-6 border-t border-line pt-5">
          <AddressChecker />
        </div>
      </Panel>
    </div>
  )
}
