import { describe, expect, it } from 'vitest'
import { detectChain, guessIsRight, PLAY_STEPS } from './play'
import { SCENARIOS_FALLBACK } from './scenarios'

describe('detectChain：只看格式，給友善說明用', () => {
  it('劇本地址（大小寫不拘）認得出來', () => {
    expect(detectChain('TOtcOut01')).toBe('demo')
    expect(detectChain(' totcout01 ')).toBe('demo')
  })
  it('TRON / EVM / BTC / 其他', () => {
    expect(detectChain('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('tron')
    expect(detectChain('0xdAC17F958D2ee523a2206206994597C13D831ec7')).toBe('evm')
    expect(detectChain('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')).toBe('btc')
    expect(detectChain('1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa')).toBe('btc')
    expect(detectChain('hello')).toBe('unknown')
    expect(detectChain('   ')).toBe('empty')
  })
})

describe('試玩三步', () => {
  it('情境一 → 七 → 四，且快照處置與劇本預期一致', () => {
    expect(PLAY_STEPS.map((s) => s.scenarioId)).toEqual([1, 7, 4])
    for (const step of PLAY_STEPS) {
      const scenario = SCENARIOS_FALLBACK.find((s) => s.id === step.scenarioId)
      expect(step.offline.decision).toBe(scenario?.expect)
    }
  })
  it('「不該直接放行」涵蓋暫緩與加強審查', () => {
    expect(guessIsRight('hold', 'block')).toBe(true)
    expect(guessIsRight('hold', 'review')).toBe(true)
    expect(guessIsRight('hold', 'pass')).toBe(false)
    expect(guessIsRight('pass', 'pass')).toBe(true)
  })
})
