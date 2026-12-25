import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { compare, priceSeries, BENCHMARK_LABEL } from '../src/engine/benchmark.js'
import { buildIndex, flowsFromActivities } from '../src/engine/returns.js'
import { exposures } from '../src/engine/companies.js'
import * as model from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'
import { act, random, addDays } from './helpers.js'

function scenario(seed, start, days, step) {
  const rnd = random(seed), activities = [], points = [], history = [], end = addDays(start, days)
  let value = 0, price = 100
  // koersreeks met gaten; bij step > 10 soms te oud
  for (let d = addDays(start, -3); d <= end; d = addDays(d, 1 + Math.floor(rnd() * step))) {
    price *= 1 + (rnd() - 0.48) * 0.04
    history.push({ date: d, value: Math.round(price * 1000) / 1000 })
  }
  history.push({ date: end, value: price })
  for (let d = start; ; d = addDays(d, 1 + Math.floor(rnd() * 12))) {
    if (d > end) d = end
    value *= 1 + (rnd() - 0.48) * 0.05
    const x = d === start ? 0 : rnd(), v = Math.round((50 + rnd() * 900) * 100) / 100
    if (x < 0.3) { activities.push(act('BUY', d, v, 1)); value += v }
    else if (x < 0.36 && value > 100) { const s = Math.round(value * rnd() * 0.5 * 100) / 100; activities.push(act('SELL', d, s, 1)); value -= s }
    else if (x < 0.42) activities.push(act('DIVIDEND', d, 12, 1.8))
    else if (x < 0.45) activities.push(act('FEE', d, 2.5))
    points.push({ date: d, value: Math.round(value * 100) / 100 })
    if (d === end) break
  }
  return { activities, points, history }
}

let compared = 0
function same(a, b, path) {
  if (typeof b === 'number') {
    assert.ok(typeof a === 'number' && Math.abs(a - b) < 1e-6, `${path}: ${a} != ${b}`)
    compared++
  } else if (b && typeof b === 'object') {
    assert.ok(a && typeof a === 'object', path)
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), path)
    for (const k of Object.keys(b)) same(a[k], b[k], `${path}.${k}`)
  } else assert.equal(a, b, path)
}

const holding = (isin, name, value, lines = null) => ({
  valueInBaseCurrency: value,
  assetProfile: { symbol: isin, dataSource: 'X', name, assetClass: 'EQUITY', assetSubClass: lines ? 'ETF' : 'STOCK', holdings: (lines ?? []).map(([n, w]) => ({ name: n, allocationInPercentage: w })) },
})
const FUNDS = [
  ['XF1', 'Verzonnen Wereld ETF', 1000, [['Alfa NV', 0.5], ['Beta Inc', 0.3], ['Gamma AG', 0.19]]],
  ['XF2', 'Verzonnen Europa ETF', 500, [['Alfa NV', 0.2], ['Delta SA', 0.1], ['Alfa NV', 0.05], ['Kort', -0.01]]],
  ['XF3', 'Verzonnen Leeg ETF', 250, []],
  ['XF4', 'Verzonnen Schaal ETF', 100, [['Alfa NV', 60], ['Beta Inc', 40]]],
  ['XS1', 'Alfa NV', 300, null],
  ['XS2', 'Epsilon', 40, null],
]

test('benchmark en bedrijven zijn gelijk aan de Python-versie', () => {
  const cases = [scenario(1, '2019-03-14', 2100, 5), scenario(2, '2024-05-06', 120, 3), scenario(3, '2021-02-28', 1100, 14), scenario(4, '2023-01-01', 500, 1)]
  const holdings = [FUNDS.map(f => holding(...f))]
  const out = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-I', '-B', fileURLToPath(new URL('reference/run_benchmark.py', import.meta.url))],
    { input: JSON.stringify({ benchmark: cases, funds: holdings }), maxBuffer: 1e8, encoding: 'utf8' }))
  out.benchmark.forEach((expected, i) => {
    const c = cases[i], index = buildIndex(c.points, flowsFromActivities(c.activities))
    const got = compare({ index, history: c.history, activities: c.activities, symbol: 'VWCE.DE', points: c.points })
    if (expected.status === 'ok') same(got, expected, `geval ${i}`)
    else assert.equal(got.status, 'niet beschikbaar')
  })
  assert.ok(out.benchmark.filter(b => b.status === 'ok').length >= 3 && compared > 1000, String(compared))

  const ex = exposures(FUNDS.map(([isin, name, value, lines]) => ({ isin, name, value, isFund: !!lines })),
    new Map(FUNDS.filter(f => f[3]).map(f => [f[0], { lines: f[3].map(([name, weight]) => ({ name, weight })) }])))
  same({
    companies: Object.fromEntries(ex.companies.map(c => [c.name, [c.direct, c.total]])),
    status: ex.coverage.map(c => c.status), totals: [ex.total, ex.identified, ex.unknown, ex.top5],
  }, out.funds[0], 'fondsen')
})

test('koers mag hooguit tien dagen oud zijn; lege reeks en te korte reeks', () => {
  const price = priceSeries([{ date: '2024-01-10', value: 5 }, { date: '2024-01-11', value: -1 }, { date: '2024-02-01', value: 6 }])
  assert.deepEqual(['2023-12-31', '2023-12-30', '2024-01-20', '2024-01-21', '2024-02-05'].map(price), [5, null, 5, null, 6])
  assert.equal(priceSeries([]), null)
  assert.equal(compare({ history: [] }).status, 'niet beschikbaar')
  const activities = [act('BUY', '2024-01-02', 100)]
  const points = [{ date: '2024-01-02', value: 100 }, { date: '2024-03-01', value: 110 }]
  assert.match(compare({ history: [{ date: '2024-01-02', value: 1 }], activities, points }).reden, /dekt de periode niet/)
})

test('zonder eigen TWR: benchmark over waarderingsdagen, eigen reeks leeg', () => {
  const activities = [act('BUY', '2024-01-02', 100), act('BUY', '2024-02-01', 100)]
  const history = [['2024-01-02', 10], ['2024-02-01', 20], ['2024-03-01', 30]].map(([date, value]) => ({ date, value }))
  const b = compare({ history, activities, points: [{ date: '2024-03-01', value: 250 }] })
  assert.deepEqual(b.series, [['2024-01-02', null, 0], ['2024-02-01', null, 1], ['2024-03-01', null, 2]])
  assert.equal(b.shadow, 450)
  assert.equal(b.periods.max.value, 2)
})

test('overzicht biedt de vergelijking alleen met een koersreeks', () => {
  const TODAY = '2026-06-15', data = demoState(TODAY).data
  const none = model.overview(data, TODAY).benchmark
  assert.deepEqual([none.status, none.label], ['niet beschikbaar', BENCHMARK_LABEL])
  const history = []
  for (let d = '2022-01-01'; d <= TODAY; d = addDays(d, 7)) history.push({ date: d, value: 100 + history.length * 0.2 })
  const b = model.overview(data, TODAY, () => history).benchmark
  assert.equal(b.status, 'ok')
  assert.ok(b.shadow > 0 && b.value > 0 && b.mwr.periods.max.own !== null && b.mwr.periods.max.bench > 0)
  assert.ok(b.mwr.years.length >= 3 && b.mwr.years.every(y => y.own === null || y.bench !== null))
  // wie precies de benchmark koopt, krijgt overal hetzelfde rendement
  const flows = [{ date: '2024-01-02', price: 10 }, { date: '2025-01-02', price: 12 }]
  const imported = { activities: flows.map(f => act('BUY', f.date, 10 * f.price, 0, { quantity: 10 })), issues: [] }
  const own = model.applyImport(model.emptyData(), imported)
  own.prices = [{ isin: imported.activities[0].isin, date: '2026-01-02', price: 15 }]
  const mirror = [...flows, { date: '2026-01-02', price: 15 }].map(f => ({ date: f.date, value: f.price }))
  const m = model.overview(own, '2026-01-02', () => mirror).benchmark
  assert.ok(Math.abs(m.mwr.periods.max.own - m.mwr.periods.max.bench) < 1e-9)
  assert.ok(Math.abs(m.value - m.shadow) < 1e-9)
})

test('bedrijven: exacte genormaliseerde naam, alias, dekking, landen en sectoren', () => {
  const positions = [
    { isin: 'XF1', name: 'Verzonnen Fonds Een', value: 1000, isFund: true },
    { isin: 'XF2', name: 'Verzonnen Fonds Twee', value: 200, isFund: true },
    { isin: 'XF3', name: 'Zonder koers', value: null, isFund: true },
    { isin: 'XS1', name: 'Alfa Verzonnen NV', value: 100, isFund: false },
  ]
  const contents = new Map([['XF1', {
    source: 'verzonnen', asOf: '2026-05-31', proxyOf: 'XF9',
    lines: [
      { name: '  alfa  verzonnen nv ', weight: 0.4, country: 'NL', sector: 'Techniek' },
      { name: 'Alfa Verzonnen', weight: 0.1, country: 'NL', sector: 'Techniek' },
      { name: 'Beta Klasse B', weight: 0.2, country: 'VS' },
    ],
  }]])
  const ex = exposures(positions, contents, { 'beta klasse b': 'Beta' })
  assert.deepEqual(ex.companies.map(c => [c.name, c.direct, c.via.XF1 ?? 0, c.total]),
    [['alfa verzonnen nv', 100, 400, 500], ['Beta', 0, 200, 200], ['Alfa Verzonnen', 0, 100, 100]])
  assert.deepEqual(ex.coverage.map(c => [c.isin, c.status, c.unknownValue]),
    [['XF1', 'gedeeltelijk', ex.coverage[0].unknownValue], ['XF2', 'geen gegevens', 200], ['XF3', 'geen koers', 0]])
  assert.ok(Math.abs(ex.coverage[0].unknownValue - 300) < 1e-9)
  assert.deepEqual([ex.coverage[0].source, ex.coverage[0].asOf, ex.coverage[0].proxyOf], ['verzonnen', '2026-05-31', 'XF9'])
  assert.equal(ex.total, 1300)
  assert.ok(Math.abs(ex.unknownShare - 500 / 1300) < 1e-9 && ex.top.length === 3)
  for (const list of [ex.countries, ex.sectors]) assert.ok(Math.abs(list.reduce((s, x) => s + x.value, 0) - 1300) < 1e-9)
  assert.deepEqual(ex.countries.map(c => c.name), ['onbekend', 'NL', 'VS'])
  assert.equal(exposures([], new Map()).top5Share, null)
})
