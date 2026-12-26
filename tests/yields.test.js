import test from 'node:test'
import assert from 'node:assert/strict'
import { yields, savingsYield } from '../src/app/yields.js'
import { demoState, DEMO_FUNDS } from '../src/app/demo.js'
import { overview, history, emptyData } from '../src/app/model.js'
import { degiroAccount, monthlyPortfolio } from '../src/engine/portfolio.js'
import { fromReport, mergeAureus } from '../src/app/accounts.js'
import { validateData } from '../src/storage/validate.js'
import { importAureus } from '../src/import/aureus.js'
import { aureusReport } from './fixtures/aureus.mjs'

const TODAY = '2026-06-15', A = DEMO_FUNDS[0].isin, B = DEMO_FUNDS[1].isin
const near = (a, b, e = 1e-6) => assert.ok(a != null && Math.abs(a - b) <= e, `${a} is niet ${b}`)
const act = (type, date, isin, quantity, value, fee = 0) => ({ type, date, time: '10:00', isin, name: isin, quantity, price: quantity ? value / quantity : 0, currency: 'EUR', valueInBaseCurrency: value, feeInBaseCurrency: fee, orderId: date })
const make = (acts, prices = []) => ({
  ...emptyData(), prices: prices.map(([isin, date, price]) => ({ isin, date, price })),
  sources: [{ id: 'd', kind: 'degiro', name: 'D', import: { activities: acts, issues: [], report: {}, first: acts[0].date, last: acts.at(-1).date, at: '' } }],
})

test('positie: per jaar en looptijd met de hand nagerekend', () => {
  // 1000 op 1-1-2024, 1100 eind 2024 (+10%), 1210 eind 2025 (+10%)
  const v = yields(make([act('BUY', '2023-12-31', A, 10, 1000)], [[A, '2024-12-31', 110], [A, '2025-12-31', 121]]), '2025-12-31')
  const p = v.held[0]
  near(p.years.get(2024).value, 0.1, 2e-4); near(p.years.get(2025).value, 0.1, 2e-4)
  near(p.life.value, 0.1, 2e-4); assert.equal(p.life.kind, 'jaar')
})

test('positie: verkocht, dividend, korter dan een jaar, ontbrekende koers', () => {
  let v = yields(make([act('BUY', '2025-03-01', A, 10, 1000), act('DIVIDEND', '2025-06-01', A, 0, 50), act('SELL', '2025-08-28', A, 10, 1050)]), TODAY)
  assert.deepEqual([v.held.length, v.sold.length, v.sold[0].life.kind], [0, 1, 'periode'])
  assert.ok(v.sold[0].life.value > 0.099 && v.sold[0].life.value < 0.106)
  assert.deepEqual([...v.sold[0].years.keys()], [2025])
  // geen koers rond het jaareinde: jaren onbekend, looptijd wel
  v = yields(make([act('BUY', '2024-03-01', A, 10, 1000)], [[A, TODAY, 120]]), TODAY)
  assert.deepEqual([v.held[0].years.get(2024), v.held[0].years.get(2025), v.held[0].years.get(2026)], [null, null, null])
  assert.ok(v.held[0].life.value > 0)
})

test('een bron met een enkel fonds heeft hetzelfde rendement als dat fonds en als het overzicht', () => {
  const data = make([act('BUY', '2023-02-01', A, 10, 1000, 2), act('BUY', '2024-05-01', A, 5, 600, 2), act('DIVIDEND', '2025-05-01', A, 0, 20)],
    [[A, '2023-12-31', 108], [A, '2024-12-31', 118], [A, '2025-12-31', 125], [A, TODAY, 130]])
  const v = yields(data, TODAY), s = v.sources[0], p = v.held[0], o = overview(data, TODAY)
  near(s.life.value, p.life.value); near(s.life.value, o.returns.value)
  for (const y of [2023, 2024, 2025, 2026]) near(s.years.get(y).value, p.years.get(y).value, 1e-6)
  assert.equal(v.total, null)
})

test('positie: fondsen los van elkaar; samen gewogen tussen beide in', () => {
  const v = yields(make([act('BUY', '2025-01-01', A, 10, 1000), act('BUY', '2025-01-01', B, 10, 1000)], [[A, '2026-01-01', 120], [B, '2026-01-01', 90]]), '2026-01-01')
  near(v.held.find(p => p.id === A).life.value, 0.2, 2e-4); near(v.held.find(p => p.id === B).life.value, -0.1, 2e-4); near(v.sources[0].life.value, 0.05, 2e-4)
})

test('spaarrekening: rente per jaar uit ingevulde rente, zonder gegevens onbekend', () => {
  const a = { type: 'spaar', rate: 2, balances: [{ date: '2023-12-31', value: 10000 }, { date: '2025-12-31', value: 10404 }], interest: [{ year: 2024, amount: 200 }, { year: 2025, amount: 204 }] }
  const y = savingsYield(a, '2025-12-31')
  near(y.years.get(2024).value, 0.02, 1e-4); near(y.years.get(2025).value, 0.02, 1e-4); near(y.life.value, 0.02, 1e-4)
  // een storting halverwege verandert het rendement niet als de rente meegroeit
  const more = savingsYield({ ...a, interest: [{ year: 2025, amount: 300 }], balances: [{ date: '2024-12-31', value: 10000 }, { date: '2025-07-01', value: 20000 }, { date: '2025-12-31', value: 20300 }] }, '2025-12-31')
  near(more.years.get(2025).value, 300 / (10000 * 0.25 + 20000 * 0.75), 0.003)
  // lopend jaar volgt uit het rentepercentage
  const now = savingsYield({ ...a, interest: [], balances: [{ date: '2025-12-31', value: 5000 }] }, '2026-12-31')
  near(now.years.get(2026).value, 0.02, 1e-4)
  const none = savingsYield({ ...a, interest: [] }, '2025-12-31')
  assert.deepEqual([none.life, none.years.get(2024)], [null, null])
  assert.equal(savingsYield({ ...a, balances: [{ date: TODAY, value: 1 }] }, TODAY).life, null)
})

test('Auréus: resultaat per fonds uit het rapport, samengevoegd per jaar', async () => {
  const raw = await importAureus(await aureusReport()), src = { id: 'a', name: 'Auréus', ...fromReport(raw) }
  assert.ok(src.results.length > 0 && src.results.every(r => r.from.endsWith('-01-01')))
  const data = { ...emptyData(), sources: [src] }
  assert.deepEqual(validateData(structuredClone(data)).sources[0].results, src.results)
  const v = yields(data, src.asOf)
  for (const p of v.held) { const r = src.results.find(x => x.name === p.name); if (r?.begin > 0) near(p.years.get(r.year).value, (r.result + r.income) / (r.begin + (r.end - r.begin - r.result) / 2), 0.02) }
  const older = { ...src, asOf: '2030-12-31', results: src.results.map(r => ({ ...r, year: r.year - 1, from: '2030-01-01', asOf: '2030-12-31' })), months: [], years: [] }
  assert.deepEqual([...new Set(mergeAureus(older, { ...src }).source.results.map(r => r.year))], [2030, 2031])
  const { results, ...old } = src
  assert.ok(yields({ ...data, sources: [old] }, src.asOf).held.every(p => p.missing && p.life === null))
  assert.doesNotThrow(() => validateData({ ...data, sources: [old] }))
})

test('voorbeeld: alle bronnen en posities, totaal gelijk aan het overzicht, geen NaN', () => {
  const { data } = demoState(TODAY), v = yields(data, TODAY)
  assert.deepEqual(v.sources.map(s => s.kind), ['degiro', 'aureus', 'bank'])
  assert.equal(v.total.life.value, overview(data, TODAY).returns.value)
  for (const r of [...v.sources, ...v.held]) for (const c of [r.life, ...r.years.values()]) assert.ok(c === null || Number.isFinite(c.value))
  assert.ok(v.sources.every(s => s.life) && v.held.filter(p => p.account === 'DEGIRO').every(p => p.life && p.years.get(2025)))
  validateData(data)
})

test('volatiliteit: maandrendementen van alle rekeningen samen, los van stortingen', () => {
  const day = n => new Date(Date.UTC(2025, n, 0)).toISOString().slice(0, 10), rates = [0.02, -0.01, 0.03, 0, -0.02, 0.01, 0.02, -0.03]
  let price = 100
  const prices = [[A, day(1), 100], ...rates.map((r, i) => [A, day(i + 2), price *= 1 + r])]
  const one = make([act('BUY', '2025-01-31', A, 10, 1000)], prices)
  const months = monthlyPortfolio([degiroAccount(one.sources[0], one.prices)], day(9))
  months.forEach((m, i) => near(m.value, rates[i], 1e-9)); assert.equal(months.length, 8)
  // twee rekeningen: ook dan een schatting, gelijk aan die van een rekening met hetzelfde fonds
  const two = { ...one, sources: [one.sources[0], { ...one.sources[0], id: 'e', name: 'E' }] }
  const logs = rates.map(Math.log1p), mean = logs.reduce((a, b) => a + b) / 8
  const sigma = Math.sqrt(logs.reduce((t, x) => t + (x - mean) ** 2, 0) / 7 * 12)
  near(history(two, day(9)).vol.sigma, sigma, 1e-9); near(history(one, day(9)).vol.sigma, sigma, 1e-9)
  assert.equal(history(make([act('BUY', '2025-01-31', A, 10, 1000)], prices.slice(0, 4)), day(4)).vol, null)
})
test('volatiliteit: voorbeeld met DEGIRO en Auréus heeft een eigen schatting', () => {
  const v = history(demoState(TODAY).data, TODAY).vol
  assert.ok(v.sigma > 0 && v.sigma < 0.5 && v.months >= 6, JSON.stringify(v))
})

test('projectie: korte historie omgerekend naar een jaar, heel kort niet', () => {
  const buy = act('BUY', '2025-01-01', A, 10, 1000)
  let h = history(make([buy], [[A, '2025-10-01', 110]]), '2025-10-01')
  assert.equal(h.short, true); near(h.mwr, (1.1 ** (365.2425 / 273) - 1) * 100, 0.01)
  h = history(make([buy], [[A, '2025-03-01', 110]]), '2025-03-01')
  assert.deepEqual([h.short, h.mwr], [false, null])
})
test('projectie: alleen Auréus rekent met het rendement uit het rapport', async () => {
  const src = { id: 'a', name: 'Auréus', ...fromReport(await importAureus(await aureusReport())) }
  // jaren met beginwaarde: 2030 (-2%) en 2031 t/m 31 maart (-1,73%)
  const h = history({ ...emptyData(), sources: [src] }, '2031-03-31'), days = 365 + 90
  near(h.twr, ((0.98 * 0.9827) ** (365.2425 / days) - 1) * 100, 1e-6)
})
