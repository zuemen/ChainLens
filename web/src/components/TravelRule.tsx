import type { TravelRuleInfo, TravelRuleResult } from '../api/types'
import { useLang } from '../i18n'
import { Panel } from './Panel'

type FieldKey = Exclude<keyof TravelRuleInfo, 'originator_type' | 'beneficiary_type'>

/** 輸入欄位：標籤與後端 FIELD_LABELS 相同；extended＝逾新臺幣 3 萬元才需要 */
const FIELDS: { key: FieldKey; zh: string; en: string; party: 'originator' | 'beneficiary'; when: 'always' | 'natural' | 'legal'; extended: boolean }[] = [
  { key: 'originator_name', zh: '轉出人姓名或名稱', en: 'Originator name', party: 'originator', when: 'always', extended: false },
  { key: 'originator_wallet', zh: '轉出錢包', en: 'Originator wallet', party: 'originator', when: 'always', extended: false },
  { key: 'originator_birth_date', zh: '轉出人出生日期', en: 'Originator date of birth', party: 'originator', when: 'natural', extended: true },
  { key: 'originator_address', zh: '轉出人住所地址', en: 'Originator residential address', party: 'originator', when: 'natural', extended: true },
  { key: 'originator_official_id', zh: '轉出人官方辨識編號', en: 'Originator official ID', party: 'originator', when: 'legal', extended: true },
  { key: 'originator_registered_address', zh: '轉出人設立登記地址', en: 'Originator registered address', party: 'originator', when: 'legal', extended: true },
  { key: 'beneficiary_name', zh: '接收人姓名或名稱', en: 'Beneficiary name', party: 'beneficiary', when: 'always', extended: false },
  { key: 'beneficiary_wallet', zh: '接收錢包', en: 'Beneficiary wallet', party: 'beneficiary', when: 'always', extended: false },
  { key: 'beneficiary_official_id', zh: '接收人官方辨識編號', en: 'Beneficiary official ID', party: 'beneficiary', when: 'legal', extended: true },
  { key: 'beneficiary_country', zh: '接收人所在國家', en: 'Beneficiary country', party: 'beneficiary', when: 'always', extended: true },
  { key: 'beneficiary_city', zh: '接收人所在城市', en: 'Beneficiary city', party: 'beneficiary', when: 'always', extended: true },
]

/** 收付款人資訊輸入（合成資料）。清掉任一欄再審查，就能看到缺漏時怎麼被擋 */
export function TravelRuleForm({ value, onChange }: { value: TravelRuleInfo; onChange: (next: TravelRuleInfo) => void }) {
  const { t } = useLang()
  const visible = FIELDS.filter((field) => field.when === 'always' || field.when === value[`${field.party}_type`])
  return (
    <details className="mt-4 border-t border-line pt-3" data-testid="travel-rule-form">
      <summary className="cursor-pointer text-sm font-bold">
        {t('旅行規則・收付款人資訊（合成資料，可清空欄位試試）', 'Travel rule · originator and beneficiary details (synthetic; try clearing a field)')}
      </summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {(['originator', 'beneficiary'] as const).map((party) => (
          <label key={party} className="block text-xs text-muted">
            {party === 'originator' ? t('轉出人類型', 'Originator type') : t('接收人類型', 'Beneficiary type')}
            <select
              value={value[`${party}_type`]}
              onChange={(event) => onChange({ ...value, [`${party}_type`]: event.target.value as 'natural' | 'legal' })}
              className="mt-1 block w-full border p-2 text-sm text-text"
            >
              <option value="natural">{t('自然人', 'Natural person')}</option>
              <option value="legal">{t('法人', 'Legal person')}</option>
            </select>
          </label>
        ))}
        {visible.map((field) => (
          <label key={field.key} className="block text-xs text-muted">
            {t(field.zh, field.en)}
            {field.extended && <span className="ml-1">{t('（逾新臺幣 3 萬元才需要）', '(needed above NT$30,000)')}</span>}
            <input
              value={value[field.key] ?? ''}
              onChange={(event) => onChange({ ...value, [field.key]: event.target.value })}
              className="mt-1 block w-full border p-2 text-sm text-text"
            />
          </label>
        ))}
      </div>
    </details>
  )
}

/** 核對結果：齊全或缺漏、換算的新臺幣、條號與匯率出處 */
export function TravelRulePanel({ result }: { result: TravelRuleResult }) {
  const { t } = useLang()
  return (
    <Panel
      kicker={t('旅行規則・欄位核對', 'Travel rule · field check')}
      title={result.blocked ? t('必要資訊缺漏，不得執行移轉', 'Required information missing; the transfer must not proceed') : t('必要資訊齊全', 'Required information complete')}
      accent={result.blocked ? 'var(--color-signal)' : 'var(--color-pass)'}
    >
      <div data-testid="travel-rule-result">
        <p className="text-sm leading-relaxed">{t(result.reason_zh, result.reason_en)}</p>
        <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {result.fields.map((field) => (
            <li key={field.key} className="flex justify-between gap-3 border-b border-line py-1">
              <span>{t(field.label_zh, field.label_en)}</span>
              {field.ok ? (
                <span className="text-pass">✓ {field.value}</span>
              ) : (
                <span className="font-bold text-signal">{t('✗ 缺漏', '✗ missing')}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          {t(
            `換算：1 USDT 以 1 美元計，匯率 ${result.rate}，取自${result.rate_source_zh}，寫死不即時更新。條文：`,
            `Conversion: 1 USDT taken as 1 US dollar at ${result.rate}, from the ${result.rate_source_en}; fixed, not live. Legal basis: `,
          )}
          <a href={result.law_url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
            {t(result.law_zh, result.law_en)}
          </a>
          {t('。只核對有沒有填，不驗證真偽；全部是合成資料。', '. Only checks that fields are filled, not whether they are true; all data are synthetic.')}
        </p>
      </div>
    </Panel>
  )
}
