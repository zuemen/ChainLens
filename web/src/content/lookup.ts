/**
 * 「查任意地址」頁的示範地址與 Agentic Web 說明。
 *
 * 示範地址全部是真實鏈上地址，出處都是公開資料（附來源），用來在攤位上一鍵示範：
 * 結果頁只陳述「名單／凍結」事實與「結構訊號」，不對任何地址下結論。
 */
export interface DemoAddress {
  address: string
  /** 按鈕上的短標籤 */
  label: string
  label_en: string
  chain: 'TRON' | 'Ethereum'
  /** 為什麼選它、在哪裡查得到 */
  source_zh: string
  source_en: string
  source_url: string
}

export const DEMO_ADDRESSES: DemoAddress[] = [
  {
    address: 'TKPeVHmRfpLCKH34k3t1fT2hxnHzJMCCzv',
    label: 'Tether 已凍結',
    label_en: 'Frozen by Tether',
    chain: 'TRON',
    source_zh: 'USDT（TRC-20）合約的 AddedBlackList 事件，區塊 88,460,687（2026-11-30 UTC）',
    source_en: 'AddedBlackList event of the USDT (TRC-20) contract, block 88,460,687 (2026-11-30 UTC)',
    source_url: 'https://tronscan.org/#/transaction/54ea4c5c5ef5b4650d73a87a71a92d693ceb3b6266d87d937bbc9b34be873b78',
  },
  {
    address: 'TA3941uFAvmVibSkQ6fMJXxmaSNovX86mz',
    label: 'OFAC 名單（TRON）',
    label_en: 'OFAC list (TRON)',
    chain: 'TRON',
    source_zh: 'OFAC SDN 名單數位貨幣地址（USDT 清單），0xB10C 擷取版（commit 日期 2026-11-20）',
    source_en: 'OFAC SDN digital-currency addresses (USDT list), 0xB10C extract (commit dated 2026-11-20)',
    source_url: 'https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses',
  },
  {
    address: '0x983a81ca6FB1e441266D2FbcB7D8E530AC2E05A2',
    label: 'OFAC 名單（以太坊）',
    label_en: 'OFAC list (Ethereum)',
    chain: 'Ethereum',
    source_zh: 'OFAC SDN 名單數位貨幣地址（ETH、USDC、USDT 清單），0xB10C 擷取版（commit 日期 2026-11-20）',
    source_en: 'OFAC SDN digital-currency addresses (ETH, USDC, USDT lists), 0xB10C extract (commit dated 2026-11-20)',
    source_url: 'https://github.com/0xB10C/ofac-sanctioned-digital-currency-addresses',
  },
  {
    address: 'TZ5AwxrieGGBivxj2t2p5ttcgYAcSg9GXe',
    label: '凍結後已解除',
    label_en: 'Frozen, then released',
    chain: 'TRON',
    source_zh: 'USDT（TRC-20）合約的 RemovedBlackList 事件，區塊 88,257,564（2026-11-23 UTC）',
    source_en: 'RemovedBlackList event of the USDT (TRC-20) contract, block 88,257,564 (2026-11-23 UTC)',
    source_url: 'https://tronscan.org/#/transaction/8ece0aae69bebb518ea39b6c86b263b7a0d51deff1578dfd3f75c8ef7606cdb2',
  },
]

export type AgenticWho = 'agent' | 'code' | 'human'

/** 下一步：Agentic Web（規劃中，尚未上線；白話，不寫比賽名、不放 repo 連結、不寫未上線網址） */
export const AGENTIC_STEPS: {
  who: AgenticWho
  who_zh: string
  who_en: string
  title_zh: string
  title_en: string
  body_zh: string
  body_en: string
}[] = [
  {
    who: 'agent',
    who_zh: '代理',
    who_en: 'Agent',
    title_zh: '出金審查的代理同時去問兩個網站',
    title_en: 'The withdrawal-screening agent asks two sites at once',
    body_zh:
      '一個是「篩查網站」，問錢要去的地址；一個是「凍結索引網站」，問錢從哪裡來、有沒有被發行商凍結。不用事先簽約或寫整合程式，代理讀得懂對方網站公開的能力說明。',
    body_en:
      "One is a screening site, asked about the address the money is going to; the other is a freeze-index site, asked where the money came from and whether an issuer has frozen it. No contract or integration code is needed up front: the agent reads each site's published description of what it can do.",
  },
  {
    who: 'code',
    who_zh: '程式',
    who_en: 'Code',
    title_zh: '網頁自己的程式回頭驗證答案',
    title_en: "The page's own code re-checks the answers",
    body_zh:
      '代理轉述的答案不直接採信：網頁程式再到鏈上與原始 API 讀一次（凍結狀態讀合約、篩查結果重算），對不上就鎖住案件。',
    body_en:
      "Answers relayed by the agent are not taken at face value: the page's code reads the chain and the original APIs again (freeze status from the contract, screening results recomputed) and locks the case if anything doesn't match.",
  },
  {
    who: 'human',
    who_zh: '人',
    who_en: 'Human',
    title_zh: '人按下放行，才算數',
    title_en: 'It only counts when a person approves it',
    body_zh:
      '兩邊各自正確，合起來卻可能該擋：收款地址乾淨，但入金來源被凍結。最後一步永遠由法遵人員按「放行」或「暫緩」，每一步都留可重算的稽核紀錄。',
    body_en:
      'Each side can be right on its own and still add up to a hold: the receiving address is clean, but the incoming funds were frozen. The last step is always a compliance officer pressing Release or Hold, and every step leaves an audit trail that can be recomputed.',
  },
]
