/** Verzonnen voorbeeldgegevens: fondsen bestaan niet, ISIN-codes beginnen met XF. */
import { defaultHousehold } from './household.js'
import { defaultEstate } from './estate.js'
import { defaultGift } from './gift.js'
import { importAccount } from '../import/degiro.js'
import { isinCheckDigit, localDate } from './format.js'
import { emptyState, makeImport } from './model.js'
import { normalise } from '../engine/companies.js'
import { monthEnd } from '../engine/portfolio.js'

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

const MANAGED = ['Demo Aandelenfonds Beheer', 'Demo Rentefonds Beheer', 'Demo Vastgoedfonds Beheer']

/** Verzonnen vermogensbeheer-rekening: 3 jaar historie en het lopende jaar per maand, t/m vorige maand. */
export function demoAureus(today = localDate()) {
  const asOf = day(today, MONTHS, 0), last = Number(asOf.slice(0, 4)), upTo = Number(asOf.slice(5, 7))
  const flows = [], years = [], months = []
  const round = x => Math.round(x * 100) / 100
  let value = 0
  const step = (deposit, rate) => {
    const begin = value, result = round((begin + deposit) * rate)
    value = round(begin + deposit + result)
    return { begin, deposits: deposit, withdrawals: 0, result, end: value, twr: rate, twrCumulative: rate }
  }
  for (let year = last - 3; year < last; year++) {
    const deposit = year === last - 3 ? 20000 : 3000
    years.push({ year, ...step(deposit, 0.045), asOf })
    flows.push({ period: String(year), kind: 'in', date: `${year}-03-15`, amount: deposit })
  }
  const open = value
  for (let m = 1; m <= upTo; m++) {
    const month = `${last}-${String(m).padStart(2, '0')}`
    months.push({ month, ...step(m === 2 ? 3000 : 0, 0.004 + 0.006 * Math.sin(m)), asOf })
  }
  const deposits = months.reduce((t, m) => t + m.deposits, 0), result = round(months.reduce((t, m) => t + m.result, 0))
  years.push({ year: last, begin: open, deposits, withdrawals: 0, result, end: value, twr: round(result / (open + deposits) * 1000) / 1000, twrCumulative: 0.15, asOf })
  const position = (name, category, sub, share) => ({ name, category, sub, group: null, quantity: 100, currency: 'EUR', price: round(value * share / 100), value: Math.round(value * share), weight: share, cash: false })
  const company = (name, sub, weight) => ({ name, category: 'Aandelen', sub, group: 'Individuele aandelen', quantity: 10, currency: 'EUR', price: 100, value: 1000, weight, cash: false })
  const positions = [
    position(MANAGED[0], 'Aandelen', 'Actief', 0.6), position(MANAGED[1], 'Obligaties', 'Staats', 0.3), position(MANAGED[2], 'Alternatieve beleggingen', 'Vastgoed', 0.08),
    { name: 'Liquiditeiten', category: 'Liquiditeiten', sub: null, group: null, quantity: null, currency: 'EUR', price: null, value: Math.round(value * 0.02), weight: 0.02, cash: true },
  ]
  return {
    id: 'demo-aureus', kind: 'aureus', name: 'Auréus (voorbeeld)', account: '000', asOf, periodStart: `${last}-01-01`, startMonth: `jan-${last - 3}`, total: value,
    months, years, results: positions.filter(p => !p.cash).map((p, i) => ({ year: last, name: p.name, from: `${last}-01-01`, asOf, begin: Math.round(p.value * 0.9), result: Math.round(p.value * [0.05, 0.02, -0.01][i]), income: 0, end: p.value })), costs: [{ year: last, bank: 40, management: round(value * 0.008), interest: 0, asOf }], positions,
    contents: [{
      name: MANAGED[0], asOf, total: positions[0].value,
      lines: [company('Voorbeeld Chips NV', 'IT', 0.22), company('Proefpharma SE', 'Gezondheidszorg', 0.18), company('Testbank Groep', 'Financieel', 0.15),
        company('Verzonnen Energie', 'Energie', 0.1), company('Demo Retail', 'Consument', 0.08), company('Schijnsoft', 'IT', 0.07),
        { ...company('Demo Index ETF', 'Markt', 0.2), group: 'Markt' }],
    }],
    regions: [{ name: 'Europa', weight: 0.4, indexWeight: null }, { name: 'Noord Amerika', weight: 0.5, indexWeight: null }, { name: 'Overige', weight: 0.1, indexWeight: null }],
    sectors: [], index: null, currencies: [], benchmarks: [], issues: [], flows,
  }
}

export function demoState(today = localDate()) {
  const state = emptyState(), data = state.data
  const imported = makeImport(importAccount(demoCsv(today)), today + 'T00:00:00Z')
  const aureus = demoAureus(today)
  data.sources = [{ id: 'demo-degiro', kind: 'degiro', name: 'DEGIRO (voorbeeld)', import: imported }, aureus]
  const dates = new Map([[today, MONTHS]])
  // een koers aan elk maandeinde, zodat beide rekeningen samen te waarderen zijn
  for (let m = 0; m < MONTHS; m++) dates.set(monthEnd(day(today, m, 1).slice(0, 7)), m)
  for (const [date, m] of dates) for (const f of DEMO_FUNDS) data.prices.push({ isin: f.isin, date, price: priceAt(f, m) / 100 })
  const managed = i => `a:${aureus.id}:${normalise(MANAGED[i])}`
  data.groups = DEMO_FUNDS.map((f, i) => ({ id: `demo${i}`, naam: ['Wereld', 'Opkomend', 'Obligaties'][i], streef: [60, 20, 20][i], isins: [f.isin, ...(i === 0 ? [managed(0)] : i === 2 ? [managed(1)] : [])], voorkeur: f.isin }))
  data.splits = {
    [DEMO_FUNDS[0].isin]: { regions: { na: 65, eu: 17, as: 13, oc: 2, af: 1, la: 1 }, sectors: { it: 25, fin: 16, industrie: 11, luxe: 11, zorg: 10, com: 9, dagelijks: 6, energie: 4, grond: 4, nuts: 2, vastgoed: 2 } },
    [DEMO_FUNDS[1].isin]: { regions: { as: 78, la: 8, af: 12, eu: 2 }, sectors: { it: 26, fin: 23, luxe: 13, com: 10, industrie: 7, grond: 6, energie: 5, dagelijks: 5, zorg: 3, nuts: 2 } },
    [DEMO_FUNDS[2].isin]: { regions: { geen: 100 }, sectors: { geen: 100 } },
  }
  data.bank = [
    { id: 'demo-spaar', name: 'Spaargeld (voorbeeld)', type: 'spaar', rate: 1.5, interest: [1, 2, 3].map(n => ({ year: Number(today.slice(0, 4)) - n, amount: [98.4, 71.25, 40][n - 1] })), balances: [...Array.from({ length: 8 }, (_, i) => ({ date: monthEnd(day(today, i * 5, 1).slice(0, 7)), value: 2500 + 700 * i })), { date: today, value: 8000 }] },
    { id: 'demo-betaal', name: 'Betaalrekening (voorbeeld)', type: 'betaal', rate: null, interest: [], balances: [{ date: monthEnd(day(today, 0, 1).slice(0, 7)), value: 1200 }, { date: today, value: 1450.25 }] },
  ]
  data.forecast.savePay = 150
  const year = Number(today.slice(0, 4)), line = (id, kind, amount, from = null, to = null) => ({ id, kind, amount, from, to })
  data.household = {
    ...defaultHousehold(), fixed: 1100, living: 1500,
    people: [
      { name: 'Persoon A', born: `${year - 68}-03`, incomes: [line('demo-a1', 'aow', 14900), line('demo-a2', 'pension', 6000)] },
      { name: 'Persoon B', born: `${year - 64}-05`, incomes: [line('demo-b1', 'work', 9000, null, `${year + 3}-08`), line('demo-b2', 'aow', 14900, `${year + 3}-08`)] },
    ],
    extras: [{ id: 'demo-x1', name: 'Nieuwe auto', amount: 15000, year: year + 2 }],
  }
  data.estate = { ...defaultEstate(), kids: 2, home: 350000, mortgage: 60000, pensions: [{ before: [3000, 3000], after: [4200, 4200] }, { before: [0, 0], after: [0, 0] }] }
  data.gift = { ...defaultGift(), yearly: 500 }
  data.goals = [{ id: 'demo-g1', name: 'Verbouwing huis', child: 0, amount: 12000, year: year + 2, purpose: 'free', born: year - 33, used: false, method: null }]
  data.invest = { inleg: '500', minOrder: '' }
  return state
}
