import type { WatchlistResult } from '../api/types'
import { useLang } from '../i18n'
import { Panel } from './Panel'

/** 警方通報地址監控：合成清單比對結果。條文要求持續監控，所以只標示、不改處置 */
export function WatchlistPanel({ result }: { result: WatchlistResult }) {
  const { t } = useLang()
  const hit = result.hits.length > 0
  return (
    <Panel
      kicker={t('警方通報地址監控（合成清單）', 'Police-reported address watch (synthetic list)')}
      title={
        result.target_hit
          ? t('目標地址本身在通報清單上', 'The destination itself is on the list')
          : hit
            ? t(`上游有 ${result.hits.length} 個通報地址`, `${result.hits.length} reported address(es) upstream`)
            : t('沒有命中通報清單', 'No match on the list')
      }
      accent={result.target_hit ? 'var(--color-signal)' : hit ? 'var(--color-review)' : 'var(--color-pass)'}
    >
      <div data-testid="watchlist-result">
        <p className="inline-block border-2 border-current px-2 py-0.5 text-sm font-black" data-testid="watchlist-status">
          {t(result.status_zh, result.status_en)}
        </p>
        <p className="mt-3 text-sm leading-relaxed">{t(result.summary_zh, result.summary_en)}</p>
        {hit && (
          <ul className="mt-3 space-y-2 text-sm">
            {result.hits.map((h) => (
              <li key={h.address} className="border-l-2 border-line-strong pl-3">
                <span className="tabular font-bold">{h.address}</span>
                <span className="ml-2 text-muted">
                  {h.distance === 0 ? t('目標本身', 'the destination') : t(`上游 ${h.distance} 階`, `${h.distance} hop(s) upstream`)}・{h.report_id}・{h.reported_at}
                </span>
                {(h.reason_zh || h.reason_en) && <div className="text-xs text-muted">{t(h.reason_zh ?? '', h.reason_en ?? h.reason_zh ?? '')}</div>}
                {h.distance > 0 && <div className="tabular text-xs text-muted">{h.path.join(' → ')}</div>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs leading-relaxed text-muted">
          {t('依據：', 'Basis: ')}
          <a href={result.law_url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            {t(result.law_zh, result.law_en)}
          </a>
          {t(
            '，接獲司法警察機關通報時「應對通報之虛擬資產地址持續監控」。條文要求的是監控，所以這裡只標示命中、不改處置。',
            ': on a judicial-police report, a provider must keep the reported address under continuous monitoring. The rule asks for monitoring, so a match is flagged here without changing the decision.',
          )}
          {t(result.note_zh, result.note_en)}
        </p>
      </div>
    </Panel>
  )
}
