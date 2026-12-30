import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { SCREENING_SNAPSHOT } from '../api/snapshot'
import { SCENARIOS_FALLBACK } from '../content/scenarios'
import Screening from './Screening'

// 只 mock postScreen／getScenarios；ApiError 用真的 class，因為頁面用 `instanceof ApiError` 判斷。
vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>()
  return { ...actual, postScreen: vi.fn(), getScenarios: vi.fn() }
})

// jsdom 沒有 2d canvas，cytoscape 初始化會丟例外；這支測試在意的是頁面狀態邏輯，不是圖譜。
vi.mock('../graph/GraphView', () => ({
  GraphView: () => null,
}))

import { getScenarios, postScreen } from '../api/client'

const mockedPostScreen = vi.mocked(postScreen)
const mockedGetScenarios = vi.mocked(getScenarios)

function renderPage(url = '/screening') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Screening />
    </MemoryRouter>,
  )
}

describe('Screening 離線快照保險網（I5）', () => {
  beforeEach(() => {
    mockedPostScreen.mockReset()
    mockedGetScenarios.mockReset()
    mockedGetScenarios.mockRejectedValue(new ApiError(0, '無法連線'))
  })

  it('完全無法連線（status 0）時退回離線快照', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(0, '無法連線到分析服務，請確認網路後重試。'))
    renderPage()
    screen.getByRole('button', { name: '執行出金審查' }).click()

    await waitFor(() => expect(screen.getByText('0.73')).toBeDefined())
    expect(screen.getByText(/離線快照/)).toBeDefined()
  })

  it('後端 5xx（例如冷啟動逾時的 504）也要退回離線快照', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(504, '分析服務回應異常（HTTP 504）。'))
    renderPage()
    screen.getByRole('button', { name: '執行出金審查' }).click()

    await waitFor(() => expect(screen.getByText('0.73')).toBeDefined())
    expect(screen.getByText(/離線快照/)).toBeDefined()
  })

  it('4xx（例如 API base 設錯導致的 404）不觸發快照，只顯示錯誤訊息', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(404, '查無資料。'))
    renderPage()
    screen.getByRole('button', { name: '執行出金審查' }).click()

    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())
    expect(screen.queryByText(/離線快照/)).toBeNull()
    expect(screen.queryByText('0.73')).toBeNull()
  })

  it('帶 ?auto=1 進頁時自動執行一次審查，不必按按鈕', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(0, '無法連線'))
    renderPage('/screening?auto=1')
    await waitFor(() => expect(mockedPostScreen).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText('0.73')).toBeDefined())
  })

  it('結果下方寫出真實地址的已知漏抓率，並說明本頁兩個引擎在真實地址上分不出好壞', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(0, '無法連線'))
    renderPage('/screening?auto=1')
    const note = await screen.findByTestId('real-test-note')
    expect(note.textContent).toMatch(/漏抓 25%/)
    expect(note.textContent).toMatch(/AUC 0\.37、0\.59/)
    expect(note.textContent).toMatch(/樣本 116 個地址/)
    expect(note.textContent).toMatch(/2026-12-22/)
    expect(note.textContent).toMatch(/看過這批樣本後才定的/)
  })

  it('沒有 auto 參數時不會自己送出查詢', () => {
    renderPage()
    expect(mockedPostScreen).not.toHaveBeenCalled()
  })
})

describe('Screening 情境列與網址參數', () => {
  beforeEach(() => {
    mockedPostScreen.mockReset()
    mockedGetScenarios.mockReset()
  })

  it('API 失敗時情境列退回內建八個情境', async () => {
    mockedGetScenarios.mockRejectedValue(new ApiError(0, '無法連線'))
    renderPage()
    const chips = screen.getAllByRole('radio')
    expect(chips).toHaveLength(8)
    expect(screen.getByRole('radio', { name: /快進快出中繼/ })).toBeDefined()
  })

  it('GET /scenarios 成功時以 API 回傳為準', async () => {
    mockedGetScenarios.mockResolvedValue([{ ...SCENARIOS_FALLBACK[0], title_zh: '來自 API 的情境' }])
    renderPage()
    await waitFor(() => expect(screen.getByRole('radio', { name: /來自 API 的情境/ })).toBeDefined())
    expect(screen.getAllByRole('radio')).toHaveLength(1)
  })

  it('?case=7&auto=1 直接以情境七的目標與金額執行審查', async () => {
    mockedGetScenarios.mockRejectedValue(new ApiError(0, '無法連線'))
    mockedPostScreen.mockRejectedValue(new ApiError(404, '查無資料。'))
    renderPage('/screening?case=7&auto=1')
    await waitFor(() => expect(mockedPostScreen).toHaveBeenCalledWith('TRelay03', 200000))
    expect(screen.getByRole('radio', { name: /快進快出中繼/ }).getAttribute('aria-checked')).toBe('true')
  })

  it('點情境 chip 會切換目標、帶入該情境金額並直接審查', async () => {
    mockedGetScenarios.mockRejectedValue(new ApiError(0, '無法連線'))
    mockedPostScreen.mockRejectedValue(new ApiError(404, '查無資料。'))
    renderPage()
    screen.getByRole('radio', { name: /拆單規避固定門檻/ }).click()
    await waitFor(() => expect(mockedPostScreen).toHaveBeenCalledWith('TSplitOut01', 9000))
  })
})

describe('Screening 人工確認＋稽核紀錄', () => {
  beforeEach(() => {
    mockedPostScreen.mockReset()
    mockedGetScenarios.mockReset()
    mockedGetScenarios.mockRejectedValue(new ApiError(0, '無法連線'))
    window.localStorage.clear()
  })
  afterEach(() => window.localStorage.clear())

  async function runWith(decision: 'block' | 'review' | 'pass') {
    mockedPostScreen.mockResolvedValue({ ...SCREENING_SNAPSHOT, decision })
    renderPage()
    screen.getByRole('button', { name: '執行出金審查' }).click()
    await waitFor(() => expect(screen.getByRole('button', { name: '核定放行' })).toBeDefined())
    fireEvent.change(screen.getByLabelText('操作者名稱'), { target: { value: '王小明' } })
  }

  it('暫緩（block）：放行按鈕停用並寫原因；維持暫緩寫一列並存進 localStorage', async () => {
    await runWith('block')
    const release = screen.getByRole('button', { name: '核定放行' }) as HTMLButtonElement
    expect(release.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/理由/), { target: { value: '有理由也不行' } })
    expect(release.disabled).toBe(true)
    expect(screen.getByTestId('release-blocked').textContent).toContain('系統判定為暫緩出金')

    screen.getByRole('button', { name: '維持暫緩' }).click()
    await waitFor(() => expect(screen.getByText('稽核紀錄（1 列）')).toBeDefined())
    const table = screen.getByTestId('audit-table')
    expect(within(table).getByText('維持暫緩')).toBeDefined()
    expect(within(table).getByText('有理由也不行')).toBeDefined()
    expect(within(table).getByText('王小明')).toBeDefined()
    expect(JSON.parse(window.localStorage.getItem('chainlens.audit.v1')!)).toHaveLength(1)
    expect(screen.getByText(/紀錄只存在這台瀏覽器/)).toBeDefined()
  })

  it('加強審查（review）：沒理由不能放行，填了理由才可以', async () => {
    await runWith('review')
    const release = screen.getByRole('button', { name: '核定放行' }) as HTMLButtonElement
    expect(release.disabled).toBe(true)
    expect(screen.getByTestId('release-blocked').textContent).toContain('必須寫下理由')
    fireEvent.change(screen.getByLabelText(/理由/), { target: { value: '已取得錢包所有權證明' } })
    expect(release.disabled).toBe(false)
    release.click()
    await waitFor(() => expect(screen.getByText('稽核紀錄（1 列）')).toBeDefined())
    expect(within(screen.getByTestId('audit-table')).getByText('核定放行')).toBeDefined()
  })

  it('放行（pass）：可直接放行', async () => {
    await runWith('pass')
    const release = screen.getByRole('button', { name: '核定放行' }) as HTMLButtonElement
    expect(release.disabled).toBe(false)
    expect(screen.queryByTestId('release-blocked')).toBeNull()
  })

  it('沒填操作者時所有動作都停用', async () => {
    await runWith('pass')
    fireEvent.change(screen.getByLabelText('操作者名稱'), { target: { value: '' } })
    for (const name of ['核定放行', '維持暫緩', '退回補件', '核定申報（STR）']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it('STR 草稿標「草稿，非官方申報格式」；核定申報後出現 2 個營業日倒數', async () => {
    await runWith('block')
    expect(screen.getByTestId('str-draft-label').textContent).toBe('草稿，非官方申報格式')
    expect(screen.getByTestId('str-deadline').textContent).toContain('尚未核定')
    expect(screen.getByTestId('str-deadline').textContent).toContain('未扣國定假日')
    expect(screen.getByTestId('str-deadline').textContent).toContain('第 12 條第 2 項第 2 款')
    screen.getByRole('button', { name: '核定申報（STR）' }).click()
    await waitFor(() => expect(screen.getByTestId('str-countdown').textContent).toMatch(/^剩 \d+ 天 \d+ 小時 \d+ 分$/))
  })
})
