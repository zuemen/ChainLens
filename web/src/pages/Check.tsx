import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ApiError, postLookup } from '../api/client'
import type { FreezeRead, GraphNode, LookupResult } from '../api/types'
import { AgenticNext } from '../components/AgenticNext'
import { ErrorNotice } from '../components/ErrorNotice'
import { Panel } from '../components/Panel'
import { RealTestNote } from '../components/RealTestNote'
import { detectChain } from '../content/play'
import { DEMO_ADDRESSES } from '../content/lookup'
import { REAL_RATES, REAL_TEST } from '../content/realTest'
import { GraphView } from '../graph/GraphView'
import { useLang } from '../i18n'

function day(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : '—'
}

function time(iso: string | null | undefined): string {
  return iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : '—'
}

/** 捲到結果：扣掉固定頁首的高度，避免標題被蓋住 */
function scrollBelowHeader(el: HTMLElement | null) {
  if (!el) return
  const header = document.querySelector('header')
  const offset = (header?.getBoundingClientRect().height ?? 0) + 12
  const top = el.getBoundingClientRect().top + window.scrollY - offset
  window.scrollTo?.({ top: Math.max(0, top), behavior: 'smooth' })
}

/** 送出前的格式提示；真正的驗證（含 TRON 校驗碼）在伺服器 */
function inputHint(value: string, en: boolean): string | null {
  const kind = detectChain(value)
  if (kind === 'empty' || kind === 'tron' || kind === 'evm') return null
  if (kind === 'demo')
    return en ? 'This is a scenario address; open the Screening page for the full screening.' : '這是劇本情境的地址，請到「出金審查」頁看完整審查。'
  if (kind === 'btc')
    return en
      ? 'Bitcoin addresses are not supported. TRON (starts with T) or Ethereum (starts with 0x) addresses can be checked.'
      : '比特幣地址目前不支援。可查 TRON（T 開頭）或以太坊（0x 開頭）地址。'
  return en
    ? 'TRON (starts with T, 34 characters) and Ethereum (0x plus 40 hex characters) addresses can be checked.'
    : '目前可查 TRON（T 開頭、34 字元）與以太坊（0x 開頭、42 字元）地址。'
}

/** 英文介面時，/lookup 的中文錯誤訊息換成英文說明 */
function lookupError(err: unknown, en: boolean): string {
  if (!(err instanceof ApiError)) return en ? 'Lookup failed. Please try again later.' : '查詢失敗，請稍後再試。'
  if (!en) return err.detail
  switch (err.status) {
    case 400:
      return 'This address cannot be checked. TRON addresses start with T and are 34 characters (case-sensitive, so copy the whole thing); Ethereum addresses are 0x plus 40 hex characters.'
    case 429:
      return 'Too many lookups from this connection. Please wait a minute and try again.'
    case 503:
      return 'Live lookups are busy or paused right now. Please try again in about 10 seconds.'
    default:
      return err.detail
  }
}

function FreezeAnswer({ read }: { read: FreezeRead }) {
  const { t } = useLang()
  if (read.blacklisted === true) return <span className="font-black text-signal">{t('已凍結', 'Frozen')}</span>
  if (read.blacklisted === false) return <span className="font-bold text-pass">{t('未凍結', 'Not frozen')}</span>
  return <span className="font-bold text-review">{t('無法確認（不等於未凍結）', "Can't confirm (not the same as not frozen)")}</span>
}

function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-line py-3 sm:grid-cols-[11rem_1fr] sm:gap-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="text-sm leading-relaxed">{children}</div>
    </div>
  )
}

function FactsPanel({ result }: { result: LookupResult }) {
  const { t } = useLang()
  const { ofac, freezes, freeze_event: event, any_hit: anyHit } = result.facts
  const frozen = freezes.filter((f) => f.blacklisted === true)
  const unread = freezes.filter((f) => f.blacklisted === null)
  const title = anyHit
    ? t('有事實命中', 'A fact matched')
    : unread.length
      ? t('部分來源無法確認', "Some sources couldn't be confirmed")
      : t('名單與凍結皆未命中', 'No list or freeze match')
  return (
    <Panel kicker={t('① 事實・名單與凍結', '① Facts · lists and freezes')} title={title} accent={anyHit ? 'var(--color-signal)' : unread.length ? 'var(--color-review)' : 'var(--color-pass)'}>
      <p className="text-sm leading-relaxed text-muted">
        {t('以下是可查證的事實，每一項附來源與日期。', 'These are verifiable facts, each with its source and date.')}
        {!anyHit &&
          t(
            '未命中不代表沒有風險：名單不完整，凍結也只反映發行商已採取的行動。',
            ' No match does not mean no risk: the lists are incomplete, and freezes only reflect action an issuer has already taken.',
          )}
      </p>
      <div className="mt-3">
        <FactRow label={t('OFAC SDN 名單', 'OFAC SDN list')}>
          {ofac.hit ? (
            <span className="font-black text-signal">
              {t(`在名單上（${ofac.lists.join('、')} 清單）`, `On the list (${ofac.lists.join(', ')} lists)`)}
            </span>
          ) : (
            <span className="font-bold text-pass">{t('不在名單快照中', 'Not in the list snapshot')}</span>
          )}
          <span className="block text-xs text-muted">
            {t(
              `0xB10C 擷取版日期 ${day(ofac.list_date)}（快照下載 ${day(ofac.downloaded_at)}，${ofac.unique_addresses.toLocaleString('en-US')} 個地址）・`,
              `0xB10C extract dated ${day(ofac.list_date)} (snapshot downloaded ${day(ofac.downloaded_at)}, ${ofac.unique_addresses.toLocaleString('en-US')} addresses) · `,
            )}
            <a href={ofac.official_source} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              {t('OFAC 官方名單', 'Official OFAC list')}
            </a>
            ・
            <a href={ofac.extracted_by} target="_blank" rel="noreferrer" className="underline underline-offset-4">
              {t('地址擷取來源', 'Address extract source')}
            </a>
          </span>
          <span className="block text-xs text-muted">{t(ofac.note_zh, ofac.note_en)}</span>
        </FactRow>

        {result.chain === 'tron' ? (
          <>
            <FactRow label={t('USDT（TRON）凍結', 'USDT (TRON) freeze')}>
              <FreezeAnswer read={freezes[0]} />
              <span className="block text-xs text-muted">
                {t('現在讀取 Tether 合約 isBlackListed', 'Read live from the Tether contract isBlackListed')}・{freezes[0].source}・{time(freezes[0].read_at)}
                {freezes[0].problem && `・${t(freezes[0].problem, freezes[0].problem_en)}`}
              </span>
            </FactRow>
            {event && (
              <FactRow label={t('凍結事件紀錄', 'Freeze event record')}>
                {event.found ? (
                  <>
                    <span className="font-bold">
                      {event.event === 'AddedBlackList' ? t('加入凍結名單', 'Added to the freeze list') : t('移出凍結名單', 'Removed from the freeze list')}
                      {t(`（${event.event}）`, ` (${event.event})`)}
                    </span>
                    {t(
                      `：區塊 ${event.block?.toLocaleString('en-US')}，${time(event.block_time)}`,
                      `: block ${event.block?.toLocaleString('en-US')}, ${time(event.block_time)}`,
                    )}
                    {event.tronscan && (
                      <a href={event.tronscan} target="_blank" rel="noreferrer" className="ml-1 underline underline-offset-4">
                        {t('看鏈上交易', 'View transaction')}
                      </a>
                    )}
                  </>
                ) : (
                  <span>{t('事件快照範圍內沒有這個地址的凍結事件', 'No freeze event for this address within the event snapshot')}</span>
                )}
                <span className="block text-xs text-muted">
                  {t(
                    `快照涵蓋區塊 ${event.window_from_block.toLocaleString('en-US')}–${event.window_to_block.toLocaleString('en-US')}（${day(event.fetched_at)} 擷取）；更早的事件不在快照內，以上方即時讀取為準。`,
                    `The snapshot covers blocks ${event.window_from_block.toLocaleString('en-US')}–${event.window_to_block.toLocaleString('en-US')} (fetched ${day(event.fetched_at)}); earlier events are not included, so the live read above takes precedence.`,
                  )}
                </span>
              </FactRow>
            )}
          </>
        ) : (
          <FactRow label={t('穩定幣發行商凍結', 'Stablecoin issuer freezes')}>
            <span>
              {frozen.length ? (
                <span className="font-black text-signal">
                  {t(`${frozen.map((f) => f.token).join('、')} 已凍結`, `${frozen.map((f) => f.token).join(', ')} frozen`)}
                </span>
              ) : unread.length ? (
                <span className="font-bold text-review">{t(`${unread.length} 個合約無法確認`, `${unread.length} contracts couldn't be confirmed`)}</span>
              ) : (
                <span className="font-bold text-pass">{t(`${freezes.length} 個合約皆未凍結`, `Not frozen on any of the ${freezes.length} contracts`)}</span>
              )}
            </span>
            <ul className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs min-[420px]:grid-cols-2 sm:grid-cols-3">
              {freezes.map((f) => (
                <li key={f.token} className="flex justify-between gap-2 border-b border-line py-1" title={f.problem ? t(f.problem, f.problem_en) : undefined}>
                  <span>
                    {f.token} <span className="text-muted">{f.issuer}</span>
                  </span>
                  <FreezeAnswer read={f} />
                </li>
              ))}
            </ul>
            <span className="mt-2 block text-xs text-muted">
              {t(
                '現在讀取各合約的凍結函式（兩個免金鑰公開節點；「已凍結」與「未凍結」都要兩個節點一致才採信）',
                'Read live from each contract’s freeze function (two public no-key nodes; both "frozen" and "not frozen" require the two nodes to agree)',
              )}
              ・{time(freezes[0]?.read_at)}
            </span>
          </FactRow>
        )}
      </div>
    </Panel>
  )
}

function ModelPanel({ result }: { result: LookupResult }) {
  const { t, lang } = useLang()
  const en = lang === 'en'
  const model = result.model
  const [selected, setSelected] = useState<GraphNode | null>(null)
  const handleSelect = useCallback(
    (id: string) => setSelected(model.graph?.nodes.find((node) => node.id === id) ?? null),
    [model.graph],
  )
  const signals = en && model.signals_en?.length ? model.signals_en : model.signals_zh
  const gnnFacts = en && model.gnn_facts_en?.length ? model.gnn_facts_en : model.gnn_facts_zh
  return (
    <Panel
      kicker={t('② 模型訊號・結構分數（研究原型）', '② Model signals · structural scores (research prototype)')}
      title={model.available ? t('這個地址與最多 8 個對手方的 USDT 轉帳結構', 'USDT transfer structure of this address and up to 8 counterparties') : t('沒有金流圖', 'No flow graph')}
      accent="var(--color-model)"
    >
      {!model.available ? (
        <p className="leading-relaxed text-muted">{t(model.reason_zh, model.reason_en)}</p>
      ) : (
        <div className="space-y-4">
          <p className="border border-l-4 border-line bg-surface-2 p-3 text-sm leading-relaxed" style={{ borderLeftColor: 'var(--color-model)' }}>
            {t(model.caveat_zh, model.caveat_en)}
          </p>
          <div className="grid gap-3 border-y border-line py-4 sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted">{t('行為相似度・像不像過去被凍結的地址', 'Behaviour similarity to previously frozen addresses')}</div>
              <div className="big-num mt-1 text-4xl">
                {model.behaviour_score == null ? '—' : model.behaviour_score.toFixed(2)}
              </div>
              <div className="mt-1 text-xs text-muted">
                {t(
                  `${REAL_TEST.threshold} 以上時，一般地址約 ${REAL_RATES.falseAlarmOneIn} 個有 1 個也會這樣`,
                  `At ${REAL_TEST.threshold} or above, about 1 in ${REAL_RATES.falseAlarmOneIn} ordinary addresses score this high too`,
                )}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted">{t('規則引擎・結構分數', 'Rule engine · structural score')}</div>
              <div className="big-num mt-1 text-4xl">{model.rule_score?.toFixed(2)}</div>
            </div>
            <div>
              <div className="text-xs" style={{ color: 'var(--color-model)' }}>{t('GNN 模型・結構訊號', 'GNN model · structural signal')}</div>
              <div className="big-num mt-1 text-4xl" style={{ color: 'var(--color-model)' }}>
                {model.gnn_score == null ? '—' : model.gnn_score.toFixed(2)}
              </div>
            </div>
          </div>
          <RealTestNote variant="check" />
          <ul className="space-y-1 text-sm leading-relaxed">
            {signals?.map((line) => (
              <li key={line}>・{line}</li>
            ))}
            {gnnFacts && gnnFacts.length > 0 && (
              <li className="text-muted">
                ・{t('GNN 看到的結構：', 'Structure the GNN sees: ')}
                {gnnFacts.join(en ? '; ' : '、')}
              </li>
            )}
          </ul>
          {model.partial_zh && <p className="text-sm text-review">{t(model.partial_zh, model.partial_en)}</p>}
          {model.graph && (
            <>
              <GraphView
                payload={model.graph}
                layout="cose"
                scheme="neutral"
                focus={result.address}
                highlightPath={model.highlight_path}
                onSelect={handleSelect}
              />
              <p className="text-xs text-muted">
                {model.graph.meta.truncated
                  ? t(
                      `圖上顯示分數最高的 ${model.graph.meta.node_count} 個地址（原始共 ${model.graph.meta.total_node_count} 個）。`,
                      `Showing the ${model.graph.meta.node_count} highest-scoring addresses (of ${model.graph.meta.total_node_count}). `,
                    )
                  : t(
                      `共 ${model.graph.meta.node_count} 個地址、${model.graph.meta.edge_count} 條資金流向。`,
                      `${model.graph.meta.node_count} addresses and ${model.graph.meta.edge_count} fund flows. `,
                    )}
                {t(model.transfer_note_zh, model.transfer_note_en)}
                {t(' 點任一節點看它的結構證據。', ' Tap any node to see its structural evidence.')}
              </p>
              {selected && (
                <div className="border border-line bg-surface-2 p-3 text-sm">
                  <div className="tabular break-all">{selected.id}</div>
                  <div className="text-xs text-muted">
                    {t(selected.role_zh, selected.role_en)}・{t('結構分數', 'structural score')} {selected.score.toFixed(2)}
                  </div>
                  <p className="mt-1 leading-relaxed text-muted">{t(selected.narrative_zh, selected.narrative_en || null)}</p>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  )
}

export default function Check() {
  const { t, lang } = useLang()
  const en = lang === 'en'
  const [searchParams, setSearchParams] = useSearchParams()
  const [value, setValue] = useState(() => searchParams.get('address') ?? '')
  const [result, setResult] = useState<LookupResult | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const resultRef = useRef<HTMLDivElement>(null)
  // 一旦送出過查詢（按鈕、示範地址或網址帶入），網址 ?address= 的自動查詢就不再觸發，避免同一地址送兩次
  const ran = useRef(false)

  const run = useCallback(
    async (raw: string) => {
      const address = raw.trim()
      if (!address) return
      ran.current = true
      setValue(address)
      setSearchParams({ address }, { replace: true })
      setLoading(true)
      setError(null)
      setResult(null)
      try {
        setResult(await postLookup(address))
      } catch (err) {
        setError(err ?? new Error('lookup failed'))
      } finally {
        setLoading(false)
      }
    },
    [setSearchParams],
  )

  // 從網址帶 ?address= 進來（工作台、分享連結）時自動查一次
  useEffect(() => {
    const initial = searchParams.get('address')
    if (!ran.current && initial) void run(initial)
  }, [run, searchParams])

  // 結果畫出來之後才捲動（在 commit 之後量位置），並扣掉固定頁首高度
  useEffect(() => {
    if (result) scrollBelowHeader(resultRef.current)
  }, [result])

  useEffect(() => {
    if (!loading) return
    setElapsed(0)
    const timer = window.setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [loading])

  const hint = inputHint(value, en)
  const demo = result ? DEMO_ADDRESSES.find((d) => d.address.toLowerCase() === result.address.toLowerCase()) : undefined

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5">
        <div className="kicker">{t('查任意地址・真實鏈上資料', 'Check any address · real on-chain data')}</div>
        <h1 className="mt-1 text-3xl font-black leading-tight md:text-4xl">{t('貼一個地址，看鏈上事實', 'Paste an address, see the on-chain facts')}</h1>
        <p className="mt-2 max-w-3xl leading-relaxed text-muted">
          {t(
            'TRON 或以太坊地址都可以。先比對 OFAC 制裁名單與穩定幣發行商凍結狀態（附來源與日期）；TRON 地址再即時抓這個地址與最多 8 個對手方的 USDT 進出轉帳，跑規則引擎與 GNN 模型，看結構訊號。',
            'TRON or Ethereum addresses both work. First it matches the OFAC sanctions list and stablecoin issuer freeze status (with sources and dates); for TRON it then fetches live USDT transfers in and out of the address and up to 8 counterparties and runs the rule engine and GNN model for structural signals.',
          )}
        </p>
      </header>

      <Panel>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void run(value)
          }}
          className="grid gap-3 md:grid-cols-[1fr_auto] md:items-start"
        >
          <label className="block">
            <span className="sr-only">{t('鏈上地址', 'On-chain address')}</span>
            <input
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={t('貼上 T… 或 0x… 地址', 'Paste a T… or 0x… address')}
              autoComplete="off"
              spellCheck={false}
              className="tabular w-full border p-3 text-base"
              aria-describedby="check-hint"
            />
            <span id="check-hint" className="mt-1 block text-xs text-review" aria-live="polite">
              {hint}
            </span>
          </label>
          <button
            type="submit"
            disabled={loading || !value.trim() || detectChain(value) === 'demo'}
            className="min-h-[44px] bg-signal px-6 py-3 font-bold text-ink hover:opacity-90 disabled:opacity-40"
          >
            {loading ? t(`查詢中… ${elapsed} 秒`, `Checking… ${elapsed}s`) : t('查詢', 'Check')}
          </button>
        </form>
        <div className="mt-4">
          <div className="text-xs text-muted">{t('示範：一鍵帶入有公開出處的真實地址', 'Examples: real addresses with public sources, one tap')}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {DEMO_ADDRESSES.map((d) => (
              <button
                key={d.address}
                type="button"
                disabled={loading}
                onClick={() => void run(d.address)}
                className="min-h-[44px] border border-line-strong px-3 py-2 text-sm hover:border-text disabled:opacity-40"
              >
                <span className="font-bold">{t(d.label, d.label_en)}</span>
                <span className="ml-1 text-xs text-muted">{d.chain}</span>
              </button>
            ))}
          </div>
        </div>
        {loading && (
          <p className="mt-4 text-sm text-muted" aria-live="polite">
            {elapsed < 3
              ? t('比對 OFAC 名單、讀取發行商凍結狀態…', 'Matching the OFAC list and reading issuer freeze status…')
              : t('抓取 USDT 轉帳並跑兩個引擎（TRON 約 5–20 秒）…', 'Fetching USDT transfers and running both engines (TRON takes about 5–20 s)…')}
          </p>
        )}
      </Panel>

      {error !== null && (
        <ErrorNotice message={lookupError(error, en)} action={{ label: t('再試一次', 'Try again'), onClick: () => void run(value) }} />
      )}

      {result && (
        <div ref={resultRef} className="space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
            <div>
              <div className="text-xs text-muted">{t(`${result.chain_zh} 地址`, `${result.chain === 'tron' ? 'TRON' : 'Ethereum'} address`)}</div>
              <div className="tabular break-all text-lg font-bold">{result.address}</div>
            </div>
            <div className="text-xs text-muted">
              {t('查詢於', 'Checked at')} {time(result.checked_at)}・
              {result.cached ? t('10 分鐘內快取', 'cached within 10 minutes') : t(`耗時 ${result.elapsed_seconds} 秒`, `took ${result.elapsed_seconds} s`)}
            </div>
          </div>
          {demo && (
            <p className="text-xs text-muted">
              {t('示範地址出處：', 'Example source: ')}
              {t(demo.source_zh, demo.source_en)}・
              <a href={demo.source_url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {t('查看', 'View')}
              </a>
            </p>
          )}
          <FactsPanel result={result} />
          <ModelPanel result={result} />
          <p className="border-l-4 border-signal pl-4 text-lg font-black">{t(result.decision_note_zh, result.decision_note_en)}</p>
        </div>
      )}

      <div className="border-t border-line pt-8">
        <AgenticNext compact />
      </div>

      <p className="text-sm text-muted">
        {t('想看完整的出金審查流程（處置、證據鏈、STR 草稿）？', 'Want the full withdrawal screening flow (decision, evidence chain, STR draft)?')}
        <Link to="/play" className="ml-1 font-bold text-text underline underline-offset-4">
          {t('3 步試玩', '3-step walkthrough')}
        </Link>
        <span className="mx-1">{t('或', 'or')}</span>
        <Link to="/screening?auto=1" className="font-bold text-text underline underline-offset-4">
          {t('8 個劇本情境', '8 scenarios')}
        </Link>
      </p>
    </div>
  )
}
