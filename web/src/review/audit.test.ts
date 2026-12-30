import { describe, expect, it } from 'vitest'
import {
  addBusinessDays,
  checkAction,
  csvCell,
  latestReport,
  parseLog,
  recordAction,
  remaining,
  strDeadline,
  toCsv,
  type CaseContext,
} from './audit'

const blockCase: CaseContext = {
  scenarioId: 1,
  scenarioTitle: '集資後轉出',
  target: 'TOtcOut01',
  amountUsdt: 500000,
  systemDecision: 'block',
  riskScore: 0.8293,
  modelScore: 0.99,
}
const reviewCase: CaseContext = { ...blockCase, scenarioId: 2, target: 'TDownstream01', systemDecision: 'review', riskScore: 0.6039 }
const passCase: CaseContext = { ...blockCase, scenarioId: 4, target: 'TNormalUser01', systemDecision: 'pass', riskScore: 0.1092, modelScore: null }

// 2026-12-30 是週三；用本機時區建構，測試與時區無關
const WED = new Date(2026, 11, 30, 10, 15)

describe('規則 1：系統判定暫緩（block）不能放行', () => {
  it('有理由、有操作者也不能放行', () => {
    const check = checkAction({ action: 'release', systemDecision: 'block', reason: '客戶說明資金來源', operator: '王小明' })
    expect(check.allowed).toBe(false)
    expect(check.blocked).toContain('block_no_release')
  })

  it('維持暫緩、退回補件、核定申報都可以', () => {
    for (const action of ['hold', 'request_info', 'report'] as const) {
      expect(checkAction({ action, systemDecision: 'block', reason: '', operator: '王小明' }).allowed).toBe(true)
    }
  })

  it('recordAction 對不允許的動作丟錯，紀錄不會多一列', () => {
    const log = recordAction([], blockCase, { action: 'hold', reason: '', operator: '王小明' }, WED)
    expect(() => recordAction(log, blockCase, { action: 'release', reason: '理由', operator: '王小明' }, WED)).toThrow()
    expect(log).toHaveLength(1)
  })
})

describe('規則 2：加強審查（review）沒填理由不能放行', () => {
  it('理由空白或只有空格 → 擋', () => {
    for (const reason of ['', '   ', '\n\t']) {
      const check = checkAction({ action: 'release', systemDecision: 'review', reason, operator: '王小明' })
      expect(check.allowed).toBe(false)
      expect(check.blocked).toEqual(['review_needs_reason'])
    }
  })

  it('填了理由 → 可以放行，理由去掉前後空白後寫進紀錄', () => {
    const log = recordAction([], reviewCase, { action: 'release', reason: '  已電話確認為本人自有錢包  ', operator: '王小明' }, WED)
    expect(log[0].action).toBe('release')
    expect(log[0].reason).toBe('已電話確認為本人自有錢包')
  })

  it('系統判定放行（pass）時，人工放行不必填理由', () => {
    expect(checkAction({ action: 'release', systemDecision: 'pass', reason: '', operator: '王小明' }).allowed).toBe(true)
  })

  it('沒填操作者一律不能做任何動作', () => {
    const check = checkAction({ action: 'hold', systemDecision: 'block', reason: '', operator: ' ' })
    expect(check.blocked).toEqual(['operator_required'])
  })
})

describe('規則 3：每個動作寫一列稽核紀錄', () => {
  it('三個情境各按一次 → 三列，欄位完整', () => {
    let log = recordAction([], blockCase, { action: 'hold', reason: '上游 2 階為集資主錢包', operator: '王小明' }, WED)
    log = recordAction(log, reviewCase, { action: 'request_info', reason: '請客戶提供錢包所有權證明', operator: '王小明' }, new Date(WED.getTime() + 60_000))
    log = recordAction(log, passCase, { action: 'release', reason: '', operator: '李大華' }, new Date(WED.getTime() + 120_000))
    expect(log).toHaveLength(3)
    expect(log.map((e) => e.action)).toEqual(['hold', 'request_info', 'release'])
    expect(log[0]).toMatchObject({ target: 'TOtcOut01', systemDecision: 'block', riskScore: 0.8293, operator: '王小明', strDeadline: null })
    expect(log[0].at).toBe(WED.toISOString())
    expect(new Set(log.map((e) => e.id)).size).toBe(3)
  })

  it('不改動傳入的陣列（回傳新陣列）', () => {
    const before: never[] = []
    recordAction(before, passCase, { action: 'release', reason: '', operator: 'A' }, WED)
    expect(before).toHaveLength(0)
  })

  it('核定申報會記下 2 個營業日的期限，latestReport 取最近一次', () => {
    let log = recordAction([], blockCase, { action: 'report', reason: '', operator: 'A' }, WED)
    log = recordAction(log, blockCase, { action: 'hold', reason: '', operator: 'A' }, WED)
    expect(log[0].strDeadline).toBe(new Date(2027, 0, 1, 23, 59, 59, 999).toISOString())
    expect(latestReport(log, 'TOtcOut01')).toBe(log[0])
    expect(latestReport(log, 'TNormalUser01')).toBeNull()
  })
})

describe('營業日與倒數（跳過週六日，未扣國定假日）', () => {
  it('週三核定 → 週五截止', () => {
    expect(strDeadline(WED)).toEqual(new Date(2027, 0, 1, 23, 59, 59, 999))
  })

  it('週五核定 → 跳過週末，下週二截止', () => {
    expect(addBusinessDays(new Date(2027, 0, 1, 18), 2)).toEqual(new Date(2027, 0, 5))
  })

  it('週六、週日核定 → 週二截止', () => {
    expect(addBusinessDays(new Date(2027, 0, 2, 9), 2)).toEqual(new Date(2027, 0, 5))
    expect(addBusinessDays(new Date(2027, 0, 3, 9), 2)).toEqual(new Date(2027, 0, 5))
  })

  it('剩餘時間拆成天／小時／分，過期標 overdue', () => {
    const deadline = strDeadline(WED)
    expect(remaining(new Date(2026, 11, 31, 22, 59, 59, 999), deadline)).toEqual({ overdue: false, days: 1, hours: 1, minutes: 0 })
    expect(remaining(new Date(2027, 0, 2, 0, 30), deadline).overdue).toBe(true)
  })
})

describe('CSV 匯出', () => {
  it('跳脫逗號、雙引號、換行', () => {
    expect(csvCell('普通文字')).toBe('普通文字')
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('他說"先擋"')).toBe('"他說""先擋"""')
    expect(csvCell('第一行\n第二行')).toBe('"第一行\n第二行"')
    expect(csvCell('x\r\ny')).toBe('"x\r\ny"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(500000)).toBe('500000')
  })

  it('開頭有 UTF-8 BOM、表頭中文、每列欄數一致、理由裡的逗號引號換行不會拆欄', () => {
    const log = recordAction([], reviewCase, { action: 'release', reason: '客戶回覆："自有錢包",\n已核對', operator: '王, 小明' }, WED)
    const csv = toCsv(log)
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    const body = csv.slice(1)
    expect(body.startsWith('時間（UTC）,情境,地址,')).toBe(true)
    expect(body).toContain('"客戶回覆：""自有錢包"",\n已核對"')
    expect(body).toContain('"王, 小明"')
    expect(body).toContain(',加強審查,0.60,0.99,核定放行,')
    expect(body.endsWith('\r\n')).toBe(true)
    // 以 \r\n 切列（理由內的換行是 \n，被引號包住）
    const lines = body.trimEnd().split('\r\n')
    expect(lines).toHaveLength(2)
  })

  it('英文表頭', () => {
    expect(toCsv([], 'en').slice(1)).toBe('Time (UTC),Scenario,Address,Amount (USDT),System decision,Combined score,GNN score,Action,Reason,Operator,Filing deadline (UTC)\r\n')
  })
})

describe('localStorage 內容解析', () => {
  it('壞資料回空陣列', () => {
    expect(parseLog(null)).toEqual([])
    expect(parseLog('not json')).toEqual([])
    expect(parseLog('{"a":1}')).toEqual([])
  })

  it('好資料原樣讀回', () => {
    const log = recordAction([], passCase, { action: 'release', reason: '', operator: 'A' }, WED)
    expect(parseLog(JSON.stringify(log))).toEqual(log)
  })
})
