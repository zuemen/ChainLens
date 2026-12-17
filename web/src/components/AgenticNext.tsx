import { type AgenticWho, AGENTIC_STEPS } from '../content/lookup'
import { useLang } from '../i18n'

const WHO_COLOR: Record<AgenticWho, string> = {
  agent: 'var(--color-model)',
  code: 'var(--color-pass)',
  human: 'var(--color-signal)',
}

/** 下一步：Agentic Web（規劃中，尚未上線）。首頁與查地址結果頁共用。 */
export function AgenticNext({ compact = false }: { compact?: boolean }) {
  const { t } = useLang()
  const planned = t('規劃中，尚未上線', 'Planned, not live yet')
  return (
    <section aria-labelledby="agentic-title">
      <div className="kicker">{t('下一步・Agentic Web（規劃中，尚未上線）', 'Next · Agentic Web (planned, not live yet)')}</div>
      <h2 id="agentic-title" className={`mt-1 font-black leading-snug ${compact ? 'text-xl' : 'text-2xl md:text-4xl'}`}>
        {t('我們正在把鏈鏡做成代理網路的一員', "We're working to make ChainLens part of an agent network")}
      </h2>
      <p className="mt-3 max-w-3xl leading-relaxed text-muted">
        {t(
          '今天這一頁是你自己貼地址、自己看結果。下一步是讓交易所的審查代理替你去問：代理負責跑腿，網頁程式負責驗證，人負責決定。以下三步都還在規劃，尚未上線。',
          "Today you paste an address and read the result yourself. The next step is letting an exchange's screening agent ask on your behalf: the agent runs the errands, the page's code verifies, and a person decides. All three steps below are still being planned and are not live.",
        )}
      </p>
      <ol className="mt-6 grid gap-3 md:grid-cols-3">
        {AGENTIC_STEPS.map((step, index) => (
          <li key={step.who} className="border border-line bg-surface p-4" style={{ borderTopWidth: 2, borderTopColor: WHO_COLOR[step.who] }}>
            <div className="flex flex-wrap items-baseline gap-2 text-sm">
              <span className="tabular font-black text-muted">{index + 1}</span>
              <span className="font-bold" style={{ color: WHO_COLOR[step.who] }}>{t(step.who_zh, step.who_en)}</span>
              <span className="ml-auto border border-line-strong px-1.5 py-0.5 text-xs text-muted">{planned}</span>
            </div>
            <h3 className="mt-2 font-bold leading-snug">{t(step.title_zh, step.title_en)}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{t(step.body_zh, step.body_en)}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
