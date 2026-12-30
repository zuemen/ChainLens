import { describe, expect, it } from 'vitest'
import { REAL_RATES, REAL_TEST, percent, wilsonPercent } from './realTest'

describe('真實地址實測數字（由計數算出）', () => {
  it('計數彼此一致：116 = 81 + 35，給分的 + 不給分的 = 214', () => {
    expect(REAL_RATES.sample).toBe(116)
    expect(REAL_RATES.frozen).toBe(81)
    expect(REAL_RATES.ordinary).toBe(35)
    expect(REAL_RATES.sample + REAL_TEST.noScore).toBe(REAL_TEST.usable)
  })

  it('百分比與 README〈真實地址實測〉一致', () => {
    expect(REAL_RATES.hit).toBe(75)
    expect(REAL_RATES.miss).toBe(25)
    expect(REAL_RATES.hit + REAL_RATES.miss).toBe(100)
    expect(REAL_RATES.falseAlarm).toBe(14)
    expect(REAL_RATES.noScore).toBe(46)
    expect(REAL_RATES.falseAlarmOneIn).toBe(7)
  })

  it('Wilson 區間重現 README 的誤報 6–29%，漏抓 17–35%', () => {
    expect(REAL_RATES.falseAlarmInterval).toEqual([6, 29])
    expect(REAL_RATES.missInterval).toEqual([17, 35])
  })

  it('percent／wilsonPercent 邊界', () => {
    expect(percent(1, 3)).toBe(33)
    const [lo, hi] = wilsonPercent(0, 10)
    expect(lo).toBe(0)
    expect(hi).toBeGreaterThan(0)
  })
})
