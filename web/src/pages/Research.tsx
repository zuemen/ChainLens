import { GnnExplainer } from '../components/GnnExplainer'
import { Panel } from '../components/Panel'
import { RESEARCH_EVAL, StepF1Chart } from '../components/StepF1Chart'
import { REAL_RATES, REAL_TEST as REAL_COUNTS } from '../content/realTest'
import { useLang } from '../i18n'

const RAW = { zh: '原始 165 維', en: 'Raw 165 features' }
const METRICS = [
  { model: 'GCN', features: RAW, p: 0.48, r: 0.535, f1: 0.506, auc: 0.524 },
  { model: 'GraphSAGE', features: RAW, p: 0.581, r: 0.666, f1: 0.62, auc: 0.671 },
  { model: 'GraphSAGE', features: { zh: '原始 + SNA（消融）', en: 'Raw + SNA (ablation)' }, sna: true, p: 0.552, r: 0.66, f1: 0.601, auc: 0.648 },
  { model: 'GraphSAGE + RMP', features: RAW, p: 0.707, r: 0.621, f1: 0.661, auc: 0.692 },
  { model: 'Random Forest', features: RAW, p: 0.907, r: 0.725, f1: 0.806, auc: 0.795 },
]

/**
 * 真實地址實測成績（2026-12-22）。數字與區間照 README〈真實地址實測〉，
 * 由 research/real_labels_2026-12-22/baseline.py 重算；換一批地址重測時兩邊一起改。
 */
const REAL_TEST = [
  { zh: '上線的行為相似度', en: 'Deployed behaviour similarity', auc: 0.9, lo: 0.83, hi: 0.96, color: 'var(--color-text)' },
  { zh: '對照：只看單筆最大金額', en: 'Baseline: largest single transfer only', auc: 0.86, lo: 0.79, hi: 0.92, color: 'var(--color-line-strong)' },
]

const FINDINGS = [
  {
    num: '0.806',
    title: { zh: 'Random Forest 仍是最強基線', en: 'Random Forest is still the strongest baseline' },
    body: { zh: '重現 Weber et al. 2019。這份資料集上，圖神經網路沒有勝過樹模型。', en: 'Reproduces Weber et al. 2019. On this dataset, graph neural networks do not beat tree models.' },
  },
  {
    num: '+4.1',
    title: { zh: '反向訊息傳遞讓 GraphSAGE 提升 4.1 個百分點', en: 'Reverse message passing lifts GraphSAGE by 4.1 points' },
    body: { zh: '0.620 → 0.661。同時看「誰付錢給它」與「它付錢給誰」（AAAI 2024 Multi-GNN）。', en: '0.620 → 0.661, by looking at both "who pays it" and "whom it pays" (AAAI 2024 Multi-GNN).' },
  },
  {
    num: '43',
    title: { zh: '第 43 期起，手法一變，三個模型同時失效', en: 'From period 43 the technique changes and all three models fail together' },
    body: { zh: '暗網市場關閉後，F1 全部跌到接近 0。靠歷史標註訓練的模型追不上新手法。', en: "After a dark-web market shut down, F1 dropped to near 0 for every model. Models trained on historical labels can't keep up with new techniques." },
  },
]

/** GNN 模型（第二引擎）的 13 個特徵，全部只靠交易圖就算得出 */
const FEATURES = [
  { zh: '收款來源數', en: 'Incoming sources' },
  { zh: '付款對象數', en: 'Outgoing counterparties' },
  { zh: '轉入總額', en: 'Total inflow' },
  { zh: '轉出總額', en: 'Total outflow' },
  { zh: '轉出占比', en: 'Outflow share' },
  { zh: '資金停留時間', en: 'Dwell time' },
  { zh: '有無轉入', en: 'Has inflow' },
  { zh: '有無轉出', en: 'Has outflow' },
  { zh: '活躍時間跨度', en: 'Active time span' },
  { zh: '一小時內最多來源數', en: 'Max sources in 1 h' },
  { zh: '一小時內最多去向數', en: 'Max destinations in 1 h' },
  { zh: '轉出金額變異係數', en: 'Outflow amount CV' },
  { zh: '是否已標註實體', en: 'Labelled entity' },
]

const REPO_REAL_TEST_URL = 'https://github.com/zuemen/ChainLens/tree/main/research/real_labels_2026-12-22'
const REPO_RESEARCH_URL = 'https://github.com/zuemen/ChainLens/blob/main/docs/RESEARCH.md'

const GLOSSARY = [
  { term: 'illicit 類別', term_en: 'Illicit class', zh: '資料集中被標註為非法的交易；以下指標都只算這一類', en: 'Transactions labelled illicit in the dataset; all metrics below are for this class only' },
  { term: 'F1', zh: 'Precision（抓到的有多少是真的）與 Recall（真的有多少被抓到）的調和平均', en: 'The harmonic mean of precision (how many flagged are truly illicit) and recall (how many illicit are flagged)' },
  { term: 'PR-AUC', zh: '不同門檻下 Precision–Recall 曲線底下的面積；非法樣本稀少時比準確率更有意義', en: 'Area under the precision–recall curve across thresholds; more meaningful than accuracy when illicit samples are rare' },
  { term: '官方時間切分', term_en: 'Official temporal split', zh: '用較早的 34 期訓練、較晚的 15 期測試，避免模型偷看到未來', en: 'Train on the earlier 34 periods, test on the later 15, so the model never sees the future' },
  { term: '消融', term_en: 'Ablation', zh: '拿掉或加上某個元件，觀察成績變化，藉此確認該元件有沒有用', en: 'Remove or add one component and watch the score change, to check whether it actually helps' },
]

export default function Research() {
  const { t } = useLang()
  const best = Math.max(...METRICS.map((row) => row.f1))
  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-6">
        <div className="kicker">{t('模型研究・Elliptic 203,769 節點', 'Model research · Elliptic, 203,769 nodes')}</div>
        <h1 className="mt-2 text-3xl font-black leading-tight md:text-5xl">{t('為什麼是兩個引擎，不是一個模型', 'Why two engines, not one model')}</h1>
        <p className="mt-4 max-w-3xl leading-relaxed text-muted">
          {t(
            '我們在 Elliptic 公開比特幣交易資料集（官方時間切分）實測圖神經網路與傳統模型。結論寫在下面這張圖：模型抓得到大部分非法交易，但手法一變就同時失效。所以規則引擎負責可稽核的處置，GNN 模型只補抓變體、只升不降。',
            'We benchmarked graph neural networks against classical models on the public Elliptic Bitcoin transaction dataset (official temporal split). The chart below says it all: the models catch most illicit transactions, but fail together as soon as the technique changes. So the rule engine owns the auditable decision, and the GNN model only catches variants — it can escalate, never downgrade.',
          )}
        </p>
      </header>

      {/* 主視覺：第 43 期 */}
      <Panel
        kicker={t('主視覺', 'Key result')}
        title={t('Elliptic 測試期逐期 F1：第 43 期起三個模型同時失效', 'Per-period F1 on the Elliptic test set: all three models fail from period 43')}
        accent="var(--color-signal)"
      >
        <StepF1Chart />
        <p className="mt-4 text-sm leading-relaxed text-muted">
          {t(
            `測試期 ${RESEARCH_EVAL.test_nodes.toLocaleString('en-US')} 筆有標註交易、非法 ${RESEARCH_EVAL.test_illicit.toLocaleString('en-US')} 筆。`,
            `Test set: ${RESEARCH_EVAL.test_nodes.toLocaleString('en-US')} labelled transactions, ${RESEARCH_EVAL.test_illicit.toLocaleString('en-US')} illicit. `,
          )}
          {t('數值由 ', 'Values recomputed by ')}
          <span className="tabular">python -m chainlens.models.evaluate</span>
          {t(
            ` 載入 checkpoints/ 重算（${RESEARCH_EVAL.generated}）。第 45、46 期非法交易只有 5 筆與 2 筆，波動不具統計意義。`,
            ` from checkpoints/ (${RESEARCH_EVAL.generated}). Periods 45 and 46 have only 5 and 2 illicit transactions, so their swings are not statistically meaningful.`,
          )}
        </p>
      </Panel>

      {/* 成績卡：真實地址實測，連同簡單對照一起給 */}
      <Panel
        kicker={t('真實地址實測・2026-12-22', 'Real-address test · 2026-12-22')}
        title={t('成績卡：差距可能只是運氣，不能說模型比較好', 'Report card: the gap may be luck — we cannot say the model is better')}
        accent="var(--color-signal)"
      >
        <div className="grid gap-x-10 gap-y-6 md:grid-cols-[1.3fr_1fr]">
          <div>
            <ul className="space-y-5">
              {REAL_TEST.map((row) => (
                <li key={row.en}>
                  <div className="flex items-baseline justify-between gap-4 text-sm">
                    <span>{t(row.zh, row.en)}</span>
                    <span className="tabular whitespace-nowrap">
                      <span className="text-lg font-bold">{row.auc.toFixed(2)}</span>
                      <span className="text-muted">{t(`（${row.lo.toFixed(2)}–${row.hi.toFixed(2)}）`, ` (${row.lo.toFixed(2)}–${row.hi.toFixed(2)})`)}</span>
                    </span>
                  </div>
                  {/* 橫軸 0.5（丟銅板）到 1.0（全對）；色帶＝95% 區間、直線＝AUC */}
                  <div className="relative mt-2 h-4 bg-surface-2" aria-hidden="true">
                    <span className="absolute inset-y-0 opacity-40" style={{ left: `${(row.lo - 0.5) * 200}%`, width: `${(row.hi - row.lo) * 200}%`, backgroundColor: row.color }} />
                    <span className="absolute inset-y-0 w-1 -translate-x-1/2" style={{ left: `${(row.auc - 0.5) * 200}%`, backgroundColor: row.color }} />
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-1 flex justify-between text-xs text-muted">
              <span>{t('0.5 丟銅板', '0.5 coin flip')}</span>
              <span>{t('1.0 全對', '1.0 perfect')}</span>
            </div>
            <p className="mt-4 text-sm leading-relaxed">
              {t(
                'AUC 是把兩種地址分開的能力。兩者只差 0.04，95% 區間是 −0.03～0.11，包含 0。兩條色帶也大半重疊。',
                'AUC measures how well the two groups are told apart. The two differ by only 0.04, with a 95% interval of −0.03 to 0.11, which includes 0. The two bands also mostly overlap.',
              )}
            </p>
          </div>
          <dl className="grid grid-cols-2 content-start gap-x-4 gap-y-5">
            {[
              [t('樣本', 'Sample'), String(REAL_RATES.sample), t(`個地址：後來被凍結 ${REAL_RATES.frozen}、一般 ${REAL_RATES.ordinary}`, `addresses: ${REAL_RATES.frozen} later frozen, ${REAL_RATES.ordinary} ordinary`)],
              [t('不給分', 'No score given'), `${REAL_RATES.noScore}%`, t(`${REAL_COUNTS.usable} 個裡 ${REAL_COUNTS.noScore} 個交易太頻繁，不給分`, `${REAL_COUNTS.noScore} of ${REAL_COUNTS.usable} are too active to score`)],
              [t('誤報', 'False alarms'), `${REAL_RATES.falseAlarm}%`, t(`一般地址 ${REAL_RATES.ordinary} 個誤判 ${REAL_COUNTS.ordinaryFlagged} 個；95% 區間 ${REAL_RATES.falseAlarmInterval[0]}–${REAL_RATES.falseAlarmInterval[1]}%`, `${REAL_COUNTS.ordinaryFlagged} of ${REAL_RATES.ordinary} ordinary addresses; 95% interval ${REAL_RATES.falseAlarmInterval[0]}–${REAL_RATES.falseAlarmInterval[1]}%`)],
              [t('命中', 'Caught'), `${REAL_RATES.hit}%`, t(`凍結地址 ${REAL_RATES.frozen} 個抓到 ${REAL_COUNTS.frozenFlagged} 個`, `${REAL_COUNTS.frozenFlagged} of ${REAL_RATES.frozen} frozen addresses`)],
              [t('漏抓', 'Missed'), `${REAL_RATES.miss}%`, t(`凍結地址 ${REAL_RATES.frozen} 個漏掉 ${REAL_COUNTS.frozenMissed} 個；95% 區間 ${REAL_RATES.missInterval[0]}–${REAL_RATES.missInterval[1]}%`, `${REAL_COUNTS.frozenMissed} of ${REAL_RATES.frozen} frozen addresses; 95% interval ${REAL_RATES.missInterval[0]}–${REAL_RATES.missInterval[1]}%`)],
            ].map(([label, value, note]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="big-num mt-1 text-2xl">{value}</dd>
                <dd className="mt-1.5 text-xs leading-relaxed text-muted">{note}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="mt-5 text-xs leading-relaxed text-muted">
          {t(
            '誤報、命中與漏抓以分數 0.8 為界；這條線是看過這批樣本後才定的，數字可能偏樂觀，要換一批地址重測。凍結不等於詐騙。報告方式參考 NIST AI RMF 1.0：附不確定範圍與簡單對照。計算腳本：',
            'False alarms, catches and misses use a 0.8 cut-off chosen after seeing this sample, so they may be optimistic and need a fresh sample. Frozen does not mean fraudulent. Reporting style follows ideas from NIST AI RMF 1.0: state the uncertainty and a simple baseline. Scripts: ',
          )}
          <a href={REPO_REAL_TEST_URL} className="underline underline-offset-4 hover:text-text">research/real_labels_2026-12-22</a>
        </p>
      </Panel>

      <section className="grid gap-4 md:grid-cols-3">
        {FINDINGS.map((finding) => (
          <div key={finding.num} className="border border-line bg-surface p-5">
            <div className="big-num text-4xl">{finding.num}</div>
            <div className="mt-3 font-bold leading-snug">{t(finding.title.zh, finding.title.en)}</div>
            <p className="mt-2 text-sm leading-relaxed text-muted">{t(finding.body.zh, finding.body.en)}</p>
          </div>
        ))}
      </section>

      {/* GNN 模型卡 */}
      <Panel kicker={t('引擎二', 'Engine 2')} title={t('GNN 模型卡：GraphSAGE', 'GNN model card: GraphSAGE')} accent="var(--color-model)">
        <div className="grid gap-6 md:grid-cols-[1fr_1.2fr]">
          <dl className="grid grid-cols-2 gap-4">
            {[
              [t('特徵', 'Features'), t('13 個', '13')],
              [t('層數', 'Layers'), t('2 層', '2')],
              [t('隱藏維度', 'Hidden dim'), '16'],
              [t('訊息傳遞', 'Message passing'), t('反向（RMP）', 'Reverse (RMP)')],
              [t('權重', 'Weights'), '49 KB'],
              [t('推論', 'Inference'), 'numpy'],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="big-num mt-1 text-2xl" style={{ color: 'var(--color-model)' }}>{value}</dd>
              </div>
            ))}
          </dl>
          <div>
            <div className="text-xs text-muted">
              {t('13 個結構特徵（只靠交易圖就算得出，不需要 Elliptic 的 165 維）', "13 structural features (computable from any transaction graph — no need for Elliptic's 165)")}
            </div>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {FEATURES.map((feature) => (
                <li key={feature.zh} className="border border-line bg-surface-2 px-2 py-0.5 text-xs">{t(feature.zh, feature.en)}</li>
              ))}
            </ul>
          </div>
        </div>
        <ul className="mt-6 grid gap-3 text-sm md:grid-cols-3">
          <li className="border-l-2 border-model pl-3">
            <div className="font-bold">{t('合成資料訓練', 'Trained on synthetic data')}</div>
            <p className="mt-1 text-muted">
              {t(
                '隨機化合成劇本圖 240 張、8:2 切分。訓練時修過兩個假關聯：加入合法外部入金、豐富合法背景。',
                '240 randomised synthetic scenario graphs, 80/20 split. Two spurious correlations were fixed during training: adding legitimate external deposits and a richer legitimate background.',
              )}
            </p>
          </li>
          <li className="border-l-2 border-model pl-3">
            <div className="font-bold">{t('劇本圖八個情境全部正確', 'All eight scenarios correct')}</div>
            <p className="mt-1 text-muted">
              {t(
                '情境 1～8 的模型機率全部落在預期區間；情境七 0.98 把規則放行升為加強審查，情境八 0.10 不誤傷。',
                'Model probabilities for scenarios 1–8 all fall in the expected range: scenario 7 scores 0.98 and escalates a rule-engine release to enhanced review; scenario 8 scores 0.10 and harms no one.',
              )}
            </p>
          </li>
          <li className="border-l-2 border-signal pl-3">
            <div className="font-bold text-signal">{t('真實地址實測：很弱', 'Tested on real addresses: weak')}</div>
            <p className="mt-1 text-muted">
              {t(
                '2026-12-22 用 107 個後來被凍結的地址與 107 個一般地址實測，GNN 的 AUC 只有 0.59，規則總分 0.37（0.5 是丟銅板）。上線的行為相似度見上方成績卡。所以分數只當參考，圖只負責說明，人做最後決定。',
                "On 2026-12-22 we tested 107 later-frozen and 107 ordinary addresses: the GNN reached AUC 0.59 and the rule score 0.37 (0.5 is a coin flip). For the deployed behaviour similarity, see the report card above. Scores are for reference only, the graph only explains, and a person makes the final call.",
              )}
            </p>
          </li>
        </ul>
        <p className="mt-4 text-xs text-muted">
          {t(
            '參考：Egressy et al., AAAI 2024（reverse message passing）。實作 chainlens/models/structural.py。',
            'Reference: Egressy et al., AAAI 2024 (reverse message passing). Implementation: chainlens/models/structural.py.',
          )}
        </p>
      </Panel>

      <Panel kicker={t('給非技術讀者', 'For non-technical readers')} title={t('什麼是圖神經網路？', 'What is a graph neural network?')}>
        <GnnExplainer />
      </Panel>

      <Panel kicker="Elliptic" title={t('整體成績：F1（非法交易類別，越長越好）', 'Overall: F1 on the illicit class (longer is better)')}>
        <ul className="space-y-3">
          {[...METRICS].sort((a, b) => b.f1 - a.f1).map((row) => (
            <li key={`${row.model}-${row.features.en}`} className="grid grid-cols-[minmax(0,12rem)_1fr_3.5rem] items-center gap-4 text-sm">
              <span className={row.f1 === best ? 'font-bold' : 'text-muted'}>
                {row.model}
                {row.sna && <span className="text-muted">{t('（＋SNA）', ' (+SNA)')}</span>}
              </span>
              <span className="h-5 bg-surface-2" aria-hidden="true">
                <span
                  className="block h-full"
                  style={{ width: `${row.f1 * 100}%`, backgroundColor: row.f1 === best ? 'var(--color-text)' : row.model.includes('SAGE') ? 'var(--color-model)' : 'var(--color-line-strong)' }}
                />
              </span>
              <span className={`tabular text-right ${row.f1 === best ? 'font-bold' : 'text-muted'}`}>{row.f1.toFixed(3)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                {[t('模型', 'Model'), t('特徵', 'Features'), 'Precision', 'Recall', 'F1', 'PR-AUC'].map((head) => (
                  <th key={head} className="py-2 pr-4 font-normal">{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {METRICS.map((row) => (
                <tr key={`${row.model}-${row.features.en}`} className="border-t border-line">
                  <td className="py-2.5 pr-4">{row.model}</td>
                  <td className="py-2.5 pr-4 text-muted">{t(row.features.zh, row.features.en)}</td>
                  <td className="tabular py-2.5 pr-4">{row.p.toFixed(3)}</td>
                  <td className="tabular py-2.5 pr-4">{row.r.toFixed(3)}</td>
                  <td className="tabular py-2.5 pr-4">{row.f1.toFixed(3)}</td>
                  <td className="tabular py-2.5 pr-4">{row.auc.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-muted">
          {t(
            '五列為同一次（2026/7/3）完整資料集實測。RMP＝反向訊息傳遞。RF、GraphSAGE＋RMP、GCN 三列已由現存檢查點重算驗證；GraphSAGE 原始版為訓練當時紀錄。設定：CPU、200 epochs、hidden 64、lr 0.01、加權 CrossEntropy、weight decay 5e-4、seed 42。',
            'All five rows come from one full-dataset run (2026-07-03). RMP = reverse message passing. The RF, GraphSAGE + RMP and GCN rows were re-verified from saved checkpoints; plain GraphSAGE is as recorded at training time. Setup: CPU, 200 epochs, hidden 64, lr 0.01, weighted cross-entropy, weight decay 5e-4, seed 42.',
          )}
        </p>
      </Panel>

      <details className="border border-line bg-surface p-5">
        <summary className="cursor-pointer font-bold">{t('名詞說明與研究基礎', 'Glossary and research basis')}</summary>
        <dl className="mt-4 grid gap-x-10 gap-y-3 md:grid-cols-2">
          {GLOSSARY.map((item) => (
            <div key={item.term}>
              <dt className="font-bold">{t(item.term, item.term_en)}</dt>
              <dd className="mt-0.5 text-sm leading-relaxed text-muted">{t(item.zh, item.en)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm leading-relaxed text-muted">
          {t(
            '設計選擇根據對 14 個主流研究方向的調查（Elliptic／Elliptic2、IBM Multi-GNN、時序 GNN、可解釋性、TRON／USDT 實證等）。完整見',
            'Design choices are based on a survey of 14 research directions (Elliptic / Elliptic2, IBM Multi-GNN, temporal GNNs, explainability, TRON / USDT studies and more). Full write-up (in Chinese):',
          )}{' '}
          <a href={REPO_RESEARCH_URL} className="underline underline-offset-4 hover:text-text">docs/RESEARCH.md</a>{t('。', '.')}
        </p>
      </details>
    </div>
  )
}
