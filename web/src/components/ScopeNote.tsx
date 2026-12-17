import { useState } from 'react'
import { Link } from 'react-router-dom'
import { CAN_DO, CANNOT_DO, CHAIN_NOTE, detectChain } from '../content/play'
import { SCENARIOS_FALLBACK } from '../content/scenarios'
import { useLang } from '../i18n'

/** 能做／不能做：兩欄清單 */
export function ScopeList() {
  const { t } = useLang()
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <h3 className="border-b-2 border-pass pb-2 font-bold text-pass">{t('現在能做', 'What it can do now')}</h3>
        <ul>
          {CAN_DO.map((item) => (
            <li key={item.zh} className="flex gap-3 border-b border-line py-2.5 text-sm leading-relaxed">
              <span className="text-pass" aria-hidden="true">●</span>
              {t(item.zh, item.en)}
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="border-b-2 border-line-strong pb-2 font-bold text-muted">{t('目前不能做', "What it can't do yet")}</h3>
        <ul>
          {CANNOT_DO.map((item) => (
            <li key={item.zh} className="flex gap-3 border-b border-line py-2.5 text-sm leading-relaxed text-muted">
              <span aria-hidden="true">○</span>
              {t(item.zh, item.en)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/**
 * 「我想查自己的地址」：先看格式；TRON／以太坊地址帶去「查任意地址」頁，
 * 劇本地址（例如 TOtcOut01）直接帶去該情境。這裡本身不送任何請求。
 */
export function AddressChecker() {
  const { t, lang } = useLang()
  const [value, setValue] = useState('')
  const kind = detectChain(value)
  const demo = kind === 'demo' ? SCENARIOS_FALLBACK.find((item) => item.target.toLowerCase() === value.trim().toLowerCase()) : null
  const note = kind === 'demo' || kind === 'empty' ? null : CHAIN_NOTE[kind][lang]

  return (
    <div>
      <label className="block">
        <span className="text-sm font-bold">{t('想查自己的地址？貼上來', 'Want to check your own address? Paste it here')}</span>
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={t('貼上 TRON（T…）或以太坊（0x…）地址', 'Paste a TRON (T…) or Ethereum (0x…) address')}
          className="tabular mt-2 w-full border p-2.5"
          aria-describedby="address-note"
        />
      </label>
      <div id="address-note" aria-live="polite" className="mt-3">
        {note && (
          <div className="border border-l-4 border-line bg-surface-2 p-4 text-sm leading-relaxed" style={{ borderLeftColor: 'var(--color-model)' }}>
            <p className="font-bold">{note.title}</p>
            <p className="mt-1 text-muted">{note.body}</p>
            {kind === 'tron' || kind === 'evm' ? (
              <p className="mt-2">
                <Link to={`/check?address=${encodeURIComponent(value.trim())}`} className="font-bold underline underline-offset-4">
                  {t('查這個地址 →', 'Check this address →')}
                </Link>
              </p>
            ) : (
              <p className="mt-2">
                {t('想看鏈鏡怎麼審查，請試 8 個劇本情境：', 'To see how ChainLens screens, try the 8 scenarios:')}
                <Link to="/play" className="ml-1 font-bold underline underline-offset-4">{t('3 步試玩 →', '3-step walkthrough →')}</Link>
              </p>
            )}
          </div>
        )}
        {demo && (
          <div className="border border-l-4 border-line bg-surface-2 p-4 text-sm" style={{ borderLeftColor: 'var(--color-pass)' }}>
            <p>
              {t(
                `這是劇本情境 ${String(demo.id).padStart(2, '0')}「${demo.title_zh}」的出金地址。`,
                `This is the withdrawal address of scenario ${String(demo.id).padStart(2, '0')}, "${demo.title_en ?? demo.title_zh}".`,
              )}
              <Link to={`/screening?case=${demo.id}&auto=1`} className="ml-1 font-bold underline underline-offset-4">{t('直接審查 →', 'Screen it →')}</Link>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
