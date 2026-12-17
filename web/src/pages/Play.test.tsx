import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { SCREENING_SNAPSHOT } from '../api/snapshot'
import Play from './Play'

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>()
  return { ...actual, postScreen: vi.fn() }
})

import { postScreen } from '../api/client'

const mockedPostScreen = vi.mocked(postScreen)

function renderPage(url = '/play') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Play />
    </MemoryRouter>,
  )
}

describe('Play 先猜再看', () => {
  // 必須用大括號：beforeEach 回傳函式會被 vitest 當成 teardown 再呼叫一次 mock
  beforeEach(() => {
    mockedPostScreen.mockReset()
  })

  it('按了才揭曉：用 API 回傳的分數判斷猜對', async () => {
    mockedPostScreen.mockResolvedValue(SCREENING_SNAPSHOT)
    renderPage()
    expect(screen.queryByText('0.73')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '不該直接放行' }))
    await waitFor(() => expect(screen.getByText('0.73')).toBeDefined())
    expect(screen.getByText('✓ 你猜對了')).toBeDefined()
    expect(mockedPostScreen).toHaveBeenCalledWith('TOtcOut01', 500000)
  })

  it('連不上時用離線快照，並標示', async () => {
    mockedPostScreen.mockRejectedValue(new ApiError(0, '無法連線'))
    renderPage('/play?step=3')
    fireEvent.click(screen.getByRole('button', { name: '不該直接放行' }))
    await waitFor(() => expect(screen.getByText('✗ 跟鏈鏡判斷不一樣')).toBeDefined())
    expect(screen.getByText('0.26')).toBeDefined()
    expect(screen.getByText(/離線快照/)).toBeDefined()
  })

  it('貼真實地址：說明能查什麼並帶去查地址頁，這裡不送出請求', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/貼上 TRON/), {
      target: { value: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
    })
    expect(screen.getByText(/以太坊地址——可以查名單與凍結/)).toBeDefined()
    const link = screen.getByRole('link', { name: '查這個地址 →' })
    expect(link.getAttribute('href')).toBe('/check?address=0xdAC17F958D2ee523a2206206994597C13D831ec7')
    expect(mockedPostScreen).not.toHaveBeenCalled()
  })

  it('比特幣地址說明不支援', () => {
    renderPage()
    fireEvent.change(screen.getByPlaceholderText(/貼上 TRON/), {
      target: { value: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' },
    })
    expect(screen.getByText(/比特幣地址——目前不支援/)).toBeDefined()
    expect(screen.queryByRole('link', { name: '查這個地址 →' })).toBeNull()
  })
})
