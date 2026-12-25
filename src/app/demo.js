/** Verzonnen voorbeeldgegevens: fondsen bestaan niet, ISIN-codes beginnen met XF. */
import { importAccount } from '../import/degiro.js'
import { isinCheckDigit, localDate } from './format.js'
import { emptyState, makeImport } from './model.js'

const HEAD = 'Datum,Tijd,Valutadatum,Product,ISIN,Omschrijving,FX,Mutatie,,Saldo,,Order Id'
const isin = body => body + isinCheckDigit(body)
export const DEMO_FUNDS = [
  { isin: isin('XFDEMOWERE0'), name: 'Voorbeeld Wereldfonds', from: 8000, growth: 0.007, buy: 3 },
  { isin: isin('XFDEMOOPKO0'), name: 'Voorbeeld Opkomende Landen', from: 3000, growth: 0.004, buy: 2 },
  { isin: isin('XFDEMOOBLI0'), name: 'Voorbeeld Obligatiefonds', from: 5000, growth: 0.001, buy: 1 },
]
const MONTHS = 42
const nl = cents => (cents / 100).toFixed(2).replace('.', ',')
const priceAt = (fund, m) => Math.round(fund.from * (1 + fund.growth * m + 0.03 * Math.sin(m / 3)))

/** Maand m (0..MONTHS-1) eindigend in de maand vóór vandaag. */
const day = (today, m, d) => {
  const [y, mm] = today.split('-').map(Number)
  return new Date(Date.UTC(y, mm - 1 - MONTHS + m, d)).toISOString().slice(0, 10)
}

export function demoCsv(today = localDate()) {
  const rows = []
  const add = (iso, fund, desc, cents, order = '') => {
    const d = iso.split('-').reverse().join('-')
    rows.push([d, '10:00', d, fund?.name ?? '', fund?.isin ?? '', desc, '', 'EUR', nl(cents), 'EUR', '0,00', order].map(v => `"${v}"`).join(','))
  }
  for (let m = 0; m < MONTHS; m++) {
    add(day(today, m, 2), null, 'iDEAL Deposit', 50000)
    const fund = DEMO_FUNDS[m % DEMO_FUNDS.length], price = priceAt(fund, m), order = `demo-${m}`
    add(day(today, m, 3), fund, `Koop ${fund.buy} ${fund.name}@ ${nl(price)} EUR`, -price * fund.buy, order)
    add(day(today, m, 3), fund, 'DEGIRO Transactiekosten en/of kosten van derden', -100, order)
    if (m % 3 === 2) {
      add(day(today, m, 15), DEMO_FUNDS[0], 'Dividend', 250 + m * 20)
      add(day(today, m, 15), DEMO_FUNDS[0], 'Dividendbelasting', -Math.round((250 + m * 20) * 0.15))
    }
  }
  return [HEAD, ...rows.reverse()].join('\n')
}

export function demoState(today = localDate()) {
  const state = emptyState(), data = state.data
  data.import = makeImport(importAccount(demoCsv(today)), today + 'T00:00:00Z')
  const dates = new Map([[today, MONTHS]])
  for (let m = 0; m < MONTHS; m++) {
    const last = day(today, m + 1, 0)
    if (last.endsWith('-12-31')) dates.set(last, m)
  }
  for (const [date, m] of dates) for (const f of DEMO_FUNDS) data.prices.push({ isin: f.isin, date, price: priceAt(f, m) / 100 })
  data.groups = DEMO_FUNDS.map((f, i) => ({ id: `demo${i}`, naam: ['Wereld', 'Opkomend', 'Obligaties'][i], streef: [60, 20, 20][i], isins: [f.isin], voorkeur: f.isin }))
  data.invest = { inleg: '500', minOrder: '' }
  return state
}
