import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LookupResult } from '../api/types'
import { DEMO_ADDRESSES } from '../content/lookup'
import { LangProvider } from '../i18n'
import Check from './Check'

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>()
  return { ...actual, postLookup: vi.fn() }
})
// 金流圖用 cytoscape 畫 canvas，jsdom 畫不出來；這裡只驗文字
vi.mock('../graph/GraphView', () => ({ GraphView: () => <div data-testid="graph" /> }))

import { ApiError, postLookup } from '../api/client'

const mocked = vi.mocked(postLookup)

const OFAC = {
  hit: false,
  lists: [],
  name_zh: 'OFAC',
  list_date: '2026-11-20T08:40:43Z',
  downloaded_at: '2026-12-02T11:20:10.461Z',
  official_source: 'https://sanctionslist.ofac.treas.gov/Home/SdnList',
  extracted_by: 'https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses',
  unique_addresses: 1000,
  note_zh: '未命中不代表沒問題。',
}

const FROZEN: LookupResult = {
  address: 'TKPeVHmRfpLCKH34k3t1fT2hxnHzJMCCzv',
  chain: 'tron',
  chain_zh: 'TRON',
  checked_at: '2026-12-17T03:00:00Z',
  elapsed_seconds: 3.7,
  cached: false,
  facts: {
    ofac: OFAC,
    freezes: [{ token: 'USDT', chain: 'TRON', blacklisted: true, problem: null, source: 'api.trongrid.io', read_at: '2026-12-17T03:00:00Z' }],
    freeze_event: {
      found: true,
      event: 'AddedBlackList',
      block: 88460687,
      block_time: '2026-11-30T16:33:39.000Z',
      tx: 'abc',
      tronscan: 'https://tronscan.org/#/transaction/abc',
      window_from_block: 87112352,
      window_to_block: 88460687,
      fetched_at: '2026-12-01T08:08:42.469Z',
      source: 'https://api.trongrid.io/v1/contracts/x/events',
    },
    any_hit: true,
  },
  model: {
    available: true,
    rule_score: 0.03,
    gnn_score: 0.83,
    gnn_facts_zh: ['收款來源 1 個、付款對象 1 個'],
    signals_zh: ['在抓到的 2 階金流裡，沒有地址符合規則引擎的結構圖樣。'],
    caveat_zh: '以下是結構訊號，不是對這個地址的指控。',
    graph: { nodes: [], edges: [], meta: { node_count: 7, total_node_count: 7, edge_count: 6, truncated: false, story_zh: null, degraded: false } },
    highlight_path: [],
    partial: false,
    partial_zh: null,
    transfer_note_zh: '每個地址只抓最近 200 筆。',
  },
  decision_note_zh: '實際處置由法遵人員決定。',
}

function renderPage(url = '/check') {
  return render(
    <LangProvider>
      <MemoryRouter initialEntries={[url]}>
        <Check />
      </MemoryRouter>
    </LangProvider>,
  )
}

/** 等 React 把 setSearchParams 引發的 effect 跑完，確認沒有第二次請求 */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

describe('Check 查任意地址', () => {
  beforeEach(() => {
    mocked.mockReset()
  })
  afterEach(() => window.localStorage.clear())

  it('網址帶 address 會自動查，事實與模型訊號分開呈現', async () => {
    mocked.mockResolvedValue(FROZEN)
    renderPage(`/check?address=${FROZEN.address}`)
    await waitFor(() => expect(screen.getByText('有事實命中')).toBeDefined())
    expect(mocked).toHaveBeenCalledWith(FROZEN.address)
    expect(screen.getByText('已凍結')).toBeDefined()
    expect(screen.getAllByText(/AddedBlackList/).length).toBeGreaterThan(0)
    expect(screen.getByText('0.83')).toBeDefined()
    expect(screen.getByText('實際處置由法遵人員決定。')).toBeDefined()
    expect(document.body.textContent).not.toMatch(/洗錢|詐騙/)
    await settle()
    expect(mocked).toHaveBeenCalledTimes(1)
  })

  it('結果頁寫出已知漏抓率、樣本數、日期與門檻來由', async () => {
    mocked.mockResolvedValue(FROZEN)
    renderPage(`/check?address=${FROZEN.address}`)
    const note = await screen.findByTestId('real-test-note')
    expect(note.textContent).toMatch(/漏抓 25%/)
    expect(note.textContent).toMatch(/81 個地址，有 20 個/)
    expect(note.textContent).toMatch(/樣本 116 個地址/)
    expect(note.textContent).toMatch(/2026-12-22/)
    expect(note.textContent).toMatch(/0\.8 這條線是看過這批樣本後才定的/)
    expect(screen.getByText(/一般地址約 7 個有 1 個/)).toBeDefined()
  })

  it('沒有金流圖（以太坊）時不顯示漏抓率，避免誤以為有打分', async () => {
    mocked.mockResolvedValue({ ...FROZEN, chain: 'evm', model: { available: false, reason_zh: '金流圖目前只支援 TRON USDT（TRC-20）。' } })
    renderPage(`/check?address=${FROZEN.address}`)
    await waitFor(() => expect(screen.getByText(/金流圖目前只支援/)).toBeDefined())
    expect(screen.queryByTestId('real-test-note')).toBeNull()
  })

  it('示範地址按鈕帶入真實地址並顯示出處', async () => {
    mocked.mockResolvedValue(FROZEN)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: /Tether 已凍結/ }))
    await waitFor(() => expect(screen.getByText(/示範地址出處/)).toBeDefined())
    expect(mocked).toHaveBeenCalledWith(DEMO_ADDRESSES[0].address)
    // 第一次查詢只送一次 POST /lookup（網址 ?address= 的自動查詢不可再觸發一次）
    await settle()
    expect(mocked).toHaveBeenCalledTimes(1)
  })

  it('表單送出第一次查詢也只送一次', async () => {
    mocked.mockResolvedValue(FROZEN)
    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/貼上 T/), { target: { value: FROZEN.address } })
    fireEvent.click(screen.getByRole('button', { name: '查詢' }))
    await waitFor(() => expect(screen.getByText('有事實命中')).toBeDefined())
    await settle()
    expect(mocked).toHaveBeenCalledTimes(1)
  })

  it('示範按鈕不含沒有公開出處的「一般活躍地址」', () => {
    renderPage()
    expect(screen.queryByRole('button', { name: /一般活躍地址/ })).toBeNull()
    expect(DEMO_ADDRESSES.every((d) => d.source_url.startsWith('https://'))).toBe(true)
  })

  it('英文介面：事實、模型訊號與結語都改用英文欄位', async () => {
    window.localStorage.setItem('chainlens.lang', 'en')
    mocked.mockResolvedValue({
      ...FROZEN,
      model: {
        ...FROZEN.model,
        signals_en: ['No address in the fetched transfers matches a rule-engine pattern.'],
        caveat_en: 'These are structural signals, not an accusation.',
      },
      decision_note_en: 'Any actual decision is made by a compliance officer.',
    })
    renderPage(`/check?address=${FROZEN.address}`)
    await waitFor(() => expect(screen.getByText('A fact matched')).toBeDefined())
    expect(screen.getByText('Frozen')).toBeDefined()
    expect(screen.getByText(/No address in the fetched transfers/)).toBeDefined()
    expect(screen.getByText('Any actual decision is made by a compliance officer.')).toBeDefined()
    expect(screen.getAllByText('Planned, not live yet')).toHaveLength(3)
    expect(document.body.textContent).not.toMatch(/high risk|medium risk|low risk/i)
  })

  it('以太坊地址沒有金流圖時清楚說明', async () => {
    mocked.mockResolvedValue({
      ...FROZEN,
      address: '0x983a81ca6FB1e441266D2FbcB7D8E530AC2E05A2',
      chain: 'evm',
      chain_zh: 'Ethereum',
      facts: { ...FROZEN.facts, ofac: { ...OFAC, hit: true, lists: ['ETH', 'USDT'] }, freeze_event: null, freezes: [{ token: 'USDC', issuer: 'Circle', chain: 'Ethereum', blacklisted: true, problem: null }] },
      model: { available: false, reason_zh: '金流圖目前只支援 TRON USDT（TRC-20）。' },
    })
    renderPage('/check?address=0x983a81ca6FB1e441266D2FbcB7D8E530AC2E05A2')
    await waitFor(() => expect(screen.getByText(/金流圖目前只支援 TRON USDT/)).toBeDefined())
    expect(screen.getByText(/在名單上/)).toBeDefined()
  })

  it('錯誤時顯示伺服器的說明', async () => {
    mocked.mockRejectedValue(new ApiError(429, '請求過於頻繁，請於 60 秒後再試'))
    renderPage('/check?address=TKPeVHmRfpLCKH34k3t1fT2hxnHzJMCCzv')
    await waitFor(() => expect(screen.getByText(/請求過於頻繁/)).toBeDefined())
  })

  it('比特幣地址在送出前就提示不支援', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/貼上 T/), { target: { value: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' } })
    expect(screen.getByText(/比特幣地址目前不支援/)).toBeDefined()
  })
})
