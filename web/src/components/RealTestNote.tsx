import { Link } from 'react-router-dom'
import { REAL_RATES, REAL_TEST } from '../content/realTest'
import { useLang } from '../i18n'

/**
 * 結果頁上的已知漏抓率。數字全部來自 content/realTest.ts（由計數算出）。
 * - check：查任意地址頁，行為相似度就是實測的那個模型。
 * - screening：出金審查頁，這頁的兩個引擎在真實地址上分不出好壞，漏抓率借用行為相似度的實測並寫清楚。
 */
export function RealTestNote({ variant }: { variant: 'check' | 'screening' }) {
  const { t } = useLang()
  const r = REAL_RATES
  const caveat = t(
    `樣本 ${r.sample} 個地址（後來被凍結 ${r.frozen}、一般 ${r.ordinary}），${REAL_TEST.date} 實測；${REAL_TEST.threshold} 這條線是看過這批樣本後才定的，數字可能偏樂觀。凍結只是發行商的處置，不等於違法。`,
    `Sample of ${r.sample} addresses (${r.frozen} later frozen, ${r.ordinary} ordinary), tested ${REAL_TEST.date}. The ${REAL_TEST.threshold} cut-off was chosen after seeing this sample, so the numbers may be optimistic. A freeze is an issuer action, not proof of wrongdoing.`,
  )
  return (
    <aside
      data-testid="real-test-note"
      className="border border-l-4 border-line bg-surface-2 p-4 text-sm leading-relaxed"
      style={{ borderLeftColor: 'var(--color-review)' }}
    >
      <div className="text-xs text-muted">{t('已知漏抓率・真實地址實測', 'Known miss rate · real-address test')}</div>
      {variant === 'check' ? (
        <p className="mt-1">
          <span className="font-black">{t(`漏抓 ${r.miss}%`, `Misses ${r.miss}%`)}</span>
          {t(
            `：後來被凍結的 ${r.frozen} 個地址，有 ${REAL_TEST.frozenMissed} 個行為相似度低於 ${REAL_TEST.threshold}（95% 區間 ${r.missInterval[0]}–${r.missInterval[1]}%）。誤報 ${r.falseAlarm}%（一般地址 ${r.ordinary} 個誤判 ${REAL_TEST.ordinaryFlagged} 個）。另有 ${r.noScore}% 的地址交易太頻繁，不給分。`,
            `: of ${r.frozen} later-frozen addresses, ${REAL_TEST.frozenMissed} scored below ${REAL_TEST.threshold} on behaviour similarity (95% interval ${r.missInterval[0]}–${r.missInterval[1]}%). False alarms ${r.falseAlarm}% (${REAL_TEST.ordinaryFlagged} of ${r.ordinary} ordinary addresses). Another ${r.noScore}% of addresses are too active to score.`,
          )}
        </p>
      ) : (
        <p className="mt-1">
          {t(
            `以上是合成劇本。本頁的規則引擎與 GNN 在真實地址上分不出好壞（AUC ${REAL_TEST.ruleAuc}、${REAL_TEST.gnnAuc}，0.5 等於丟銅板），所以真實出金不能只看這張決策卡。真實地址上有實測命中率的是「查任意地址」的行為相似度：`,
            `These are synthetic scenarios. On real addresses the rule engine and GNN on this page cannot tell good from bad (AUC ${REAL_TEST.ruleAuc} and ${REAL_TEST.gnnAuc}; 0.5 is a coin flip), so a real withdrawal cannot rely on this card alone. The model with a measured hit rate on real addresses is the behaviour similarity on the Check page: `,
          )}
          <span className="font-black">{t(`漏抓 ${r.miss}%`, `misses ${r.miss}%`)}</span>
          {t(
            `（後來被凍結的 ${r.frozen} 個漏掉 ${REAL_TEST.frozenMissed} 個）、誤報 ${r.falseAlarm}%、${r.noScore}% 不給分。`,
            ` (${REAL_TEST.frozenMissed} of ${r.frozen}), false alarms ${r.falseAlarm}%, ${r.noScore}% not scored.`,
          )}
          <Link to="/check" className="ml-1 underline underline-offset-4">
            {t('查任意地址 →', 'Check an address →')}
          </Link>
        </p>
      )}
      <p className="mt-1 text-xs text-muted">
        {caveat}
        <Link to="/research" className="ml-1 underline underline-offset-4">
          {t('研究頁', 'Research page')}
        </Link>
        ・
        <a href={REAL_TEST.scriptsUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
          {t('計算腳本', 'Scripts')}
        </a>
      </p>
    </aside>
  )
}
