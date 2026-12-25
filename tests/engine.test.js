import test from 'node:test'
import assert from 'node:assert/strict'
import { computePositions, valuations } from '../src/engine/positions.js'
import { buildIndex, flowsFromActivities, shiftYears, volatility, xirr, sparseReturns } from '../src/engine/returns.js'
import { build } from '../src/engine/snapshot.js'
import { compare } from '../src/engine/benchmark.js'
import { A, B, act } from './helpers.js'

const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
const buy = (date, quantity, value, fee = 0, isin = A) => act('BUY', date, value, fee, { quantity, isin })
const sell = (date, quantity, value, fee = 0) => act('SELL', date, value, fee, { quantity })
const price = (date, p, isin = A) => ({ isin, date, price: p, currency: 'EUR', source: 'gebruiker' })

test('gemiddelde kostprijs en gerealiseerd resultaat', () => {
  const r = computePositions([buy('2024-01-02', 10, 100, 1), buy('2024-01-03', 10, 200, 1), sell('2024-01-04', 5, 100, 2)])
  assert.equal(r.positions[0].quantity, 15)
  near(r.positions[0].cost, 226.5)
  near(r.realised, 22.5) // 98 - 302/4
})

test('volledig verkocht is exact weg, ook met gebroken aantallen', () => {
  const r = computePositions([buy('2024-01-02', 0.1, 1), buy('2024-01-03', 0.2, 2), sell('2024-01-04', 0.3, 4)])
  assert.equal(r.positions.length, 0)
  assert.equal(r.cost, 0)
  near(r.realised, 1)
})

test('exact of geschat', () => {
  const acts = [buy('2024-01-02', 1, 10), buy('2024-01-20', 1, 20, 0, B)]
  const plain = valuations(acts)
  assert.deepEqual(plain.map(p => [p.value, p.exact]), [[10, true], [30, false]])
  const dated = d => valuations(acts, [price(d, 12)]).at(-1)
  assert.deepEqual([dated('2024-01-10').value, dated('2024-01-10').exact], [32, true]) // precies 10 dagen
  assert.equal(dated('2024-01-09').exact, false)
  const total = valuations(acts, [], [{ date: '2024-01-20', value: 99 }]).at(-1)
  assert.deepEqual([total.value, total.exact], [99, true])
  // vreemde valuta zonder koers naar euro is onbruikbaar
  const usd = valuations(acts, [{ isin: A, date: '2024-01-19', price: 5, currency: 'USD' }]).find(p => p.date === '2024-01-20')
  assert.equal(usd.exact, false)
  const rated = valuations(acts, [{ isin: A, date: '2024-01-19', price: 24, currency: 'USD', rate: 2 }]).at(-1)
  assert.deepEqual([rated.value, rated.exact], [32, true])
})

test('index, schrikkeldag, xirr en volatiliteit met de hand', () => {
  const idx = buildIndex([{ date: '2024-01-01', value: 100 }, { date: '2024-01-07', value: 110 }, { date: '2024-01-13', value: 231 }],
    flowsFromActivities([act('BUY', '2024-01-10', 110)]))
  near(idx.levels[2], 1.1 * 1.05) // (231-110-110)/(110+110)
  assert.equal(shiftYears('2024-02-29', 1), '2023-02-28')
  assert.equal(shiftYears('2024-02-29', 4), '2020-02-29')
  near(xirr([['2023-01-01', -100], ['2024-01-01', 110]]), 1.1 ** (365.2425 / 365) - 1, 1e-6)
  assert.equal(xirr([['2023-01-01', 100]]), null)
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `2024-${i + 1}`, value: i % 2 ? Math.expm1(0.01) : Math.expm1(-0.01), full: true, lag_days: 0 }))
  near(volatility(months).sigma, 0.01 * Math.sqrt(12 / 11) * Math.sqrt(12))
  assert.equal(volatility(months.slice(1)).status, 'te weinig maanden')
})

const run = (acts, prices, totals) => sparseReturns(valuations(acts, prices, totals), flowsFromActivities(acts))

test('MWR sinds start telt de kosten van de eerste dag mee', () => {
  const short = run([buy('2024-01-02', 1, 100, 1)], [price('2024-06-28', 111)])
  assert.equal(short.mwr.periods.max.status, 'te kort')
  near(short.mwr.periods.ytd.value, 111 / 101 - 1, 1e-6)
  near(short.mwr.years[0].value, 111 / 101 - 1, 1e-6)
  const long = run([buy('2023-01-02', 1, 100, 1)], [price('2024-01-02', 111)])
  near(long.mwr.periods.max.value, (111 / 101) ** (365.2425 / 365) - 1, 1e-6)
})

test('geen exacte waarde bij een grens: leeg met reden', () => {
  const r = run([buy('2023-06-01', 1, 100)], [price('2024-08-01', 120)])
  assert.deepEqual(r.mwr.periods.ytd, { value: null, status: 'waarde ontbreekt' })
  assert.deepEqual(r.mwr.periods['1y'], { value: null, status: 'waarde ontbreekt' })
  assert.equal(r.mwr.periods['3y'].status, 'te kort')
  assert.ok(r.mwr.periods.max.value > 0)
  assert.deepEqual(r.mwr.years.map(y => y.value), [null, null])
  assert.equal(r.twr.periods.ytd.value, null)
  assert.deepEqual(r.twr.years.map(y => y.value), [null, null])
  near(r.twr.periods.max.value, 0.2)

  const full = run([buy('2023-06-01', 1, 100)], [price('2023-12-29', 110), price('2024-08-01', 121)])
  near(full.twr.periods.ytd.value, 0.1)
  near(full.mwr.periods.ytd.value, 0.1, 1e-6)
  assert.deepEqual(full.twr.years.map(y => Math.round(y.value * 1000) / 1000), [0.1, 0.1])
  assert.ok(full.twr.months.some(m => m.value === null))
})

test('TWR alleen met een exacte waarde op elke geldstroomdatum', () => {
  const acts = [buy('2024-01-02', 1, 100), act('DIVIDEND', '2024-02-01', 2)]
  const without = run(acts, [price('2024-03-01', 110)])
  assert.deepEqual(without.twr.periods.max, { value: null, status: 'onvoldoende koersen' })
  assert.ok(without.mwr.periods.ytd.value > 0)
  const withPrice = run(acts, [price('2024-02-01', 105), price('2024-03-01', 110)])
  near(withPrice.twr.periods.max.value, (107 / 100) * (110 / 105) - 1)
  // geldstroom na de laatste exacte waardering: geen huidig rendement
  const late = run([...acts, act('DIVIDEND', '2024-04-01', 2)], [price('2024-02-01', 105), price('2024-03-01', 110)])
  assert.equal(late.twr.periods.max.value, null)
  assert.equal(late.mwr.periods.max.value, null)
  assert.equal(late.mwr.periods.ytd.value, null)
})

test('momentopname: vorm, schatting en blokkade', () => {
  const acts = [buy('2024-01-02', 2, 20, 1), act('FEE', '2024-01-02', 3), act('DIVIDEND', '2024-01-05', 1, 0.15), buy('2024-02-01', 1, 30, 0, B)]
  const s = build({ activities: acts, now: '2024-02-02T12:00:00Z' })
  assert.equal(s.schema, 3)
  assert.deepEqual(s.chart.map(r => r.length), [5, 5, 5])
  assert.deepEqual(s.chart.map(r => r[4]), [true, true, false])
  assert.deepEqual(s.chart.at(-1), ['2024-02-01', 50, 51, 53.15, false])
  assert.equal(s.summary.value, null) // laatste exacte waarde is ouder dan 10 dagen
  assert.equal(s.summary.extra_fees, 3)
  assert.equal(s.summary.transaction_fees, 1)
  assert.equal(s.benchmark.status, 'niet beschikbaar')
  assert.equal(compare().status, 'niet beschikbaar')
  assert.deepEqual([s.breakdown, s.companies], [null, null])
  assert.deepEqual(s.dividends.months, [['2024-01', 1]])

  const fresh = build({ activities: acts, prices: [price('2024-02-01', 12)], now: '2024-02-02' })
  assert.equal(fresh.summary.value, 54)
  assert.equal(fresh.summary.net_result, 3.85) // 54 - 51 + 0,85
  assert.equal(fresh.summary.net_result_after_fees, 0.85)
  assert.deepEqual(fresh.positions.map(p => [p.key, p.value]), [[B, 30], [A, 24]])
  near(fresh.positions[0].share, 30 / 54)

  const issues = [{ severity: 'blokkerend', isin: A, code: 'corporate_action' }]
  const blocked = build({ activities: acts, issues, now: '2024-02-02' })
  assert.equal(blocked.summary.value, null)
  assert.equal(blocked.twr.periods.max.status, 'import onvolledig')
  assert.equal(blocked.mwr.periods.max.value, null)
  assert.ok(blocked.chart.every(r => r[1] === null && r[4] === false))
  assert.equal(blocked.positions.find(p => p.key === A).blocked, true)
  assert.equal(build({ activities: [] }).as_of, null)
})
