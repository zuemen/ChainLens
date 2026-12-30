import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SCREENING_SNAPSHOT } from '../api/snapshot'
import { WatchlistPanel } from './Watchlist'

describe('WatchlistPanel 警方通報地址監控', () => {
  const result = SCREENING_SNAPSHOT.watchlist!

  it('一律標「條文已公布、尚未施行」與條號連結', () => {
    render(<WatchlistPanel result={result} />)
    expect(screen.getByTestId('watchlist-status').textContent).toContain('條文已公布、尚未施行')
    const link = screen.getByRole('link', { name: '《虛擬資產服務法》第 43 條第 4 項' })
    expect(link.getAttribute('href')).toBe('https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=G0400163&flno=43')
    expect(screen.getByTestId('watchlist-result').textContent).toContain('不改處置')
  })

  it('招牌情境：目標不在清單上，上游命中依階數列出並附路徑', () => {
    render(<WatchlistPanel result={result} />)
    expect(screen.getByText('上游有 3 個通報地址')).toBeDefined()
    expect(screen.getByText('TMule03')).toBeDefined()
    expect(screen.getByText('TAggregator01 → TMule03 → TOtcOut01')).toBeDefined()
    expect(screen.getByTestId('watchlist-result').textContent).toContain('合成')
  })

  it('目標本身命中時標題與顏色不同', () => {
    render(<WatchlistPanel result={{ ...result, target_hit: true, hits: [{ ...result.hits[0], address: 'TOtcOut01', distance: 0, path: ['TOtcOut01'] }] }} />)
    expect(screen.getByText('目標地址本身在通報清單上')).toBeDefined()
    expect(screen.getByText(/目標本身/)).toBeDefined()
  })

  it('沒有命中', () => {
    render(<WatchlistPanel result={{ ...result, hits: [], target_hit: false }} />)
    expect(screen.getByText('沒有命中通報清單')).toBeDefined()
  })
})
