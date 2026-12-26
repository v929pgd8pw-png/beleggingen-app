import test from 'node:test'
import assert from 'node:assert/strict'
import * as H from '../src/app/household.js'
import { netIncome, AOW_2027 } from '../src/app/rules.js'
import { demoState } from '../src/app/demo.js'
import { validateData } from '../src/storage/validate.js'
import { BOX3 } from '../src/app/projection.js'

const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} is niet ${b}`)
const JAN27 = 2027 * 12
const tax = { ...BOX3, partner: true, vrijstelling_gebruikt: 0, dividendrendement: 2 }
const line = (kind, amount, from = null, to = null) => ({ id: kind + from, kind, amount, from, to })
const home = (people, more = {}) => ({ ...H.defaultHousehold(), people, fixed: 1000, living: 1000, ...more })
const person = (born, ...incomes) => ({ name: '', born, incomes })
const flat = { first: JAN27, rate: 0, saveRate: 0, tax: null, sigma: 0 }

test('netto AOW is gelijk aan de bedragen van de SVB voor januari 2027', () => {
  near(netIncome({ pension: 1163.36 * 12 }, { aow: 1 }).net / 12, 1104.96)
  near(netIncome({ pension: 1697.79 * 12 }, { aow: 1, single: true }).net / 12, 1612.57)
  assert.equal(AOW_2027.together, 14919)
})

test('belasting over een hoger pensioen, met de hand nagerekend', () => {
  // 50.000 met AOW: 39.337 × 17,94% + 10.663 × 38,02% = 7.057,06 + 4.054,07
  // algemene korting (3.164 − 19.090 × 6,34%) × 0,50056 = 977,93; ouderenkorting 2.100 − 3.282 × 15% = 1.607,70
  const r = netIncome({ pension: 50000 }, { aow: 1 })
  near(r.tax, 7057.06 + 4054.07 - 977.93 - 1607.70, 0.05)
  near(r.health, 2510)
  near(r.net, 50000 - r.tax - r.health)
})

test('loon: arbeidskorting en geen eigen Zvw; winst wel Zvw', () => {
  // 40.000: 39.337 × 35,84% + 663 × 38,02%; kortingen 3.164 − 9.090 × 6,34% en 5.400 + 13.135 × 1,869%
  const wage = netIncome({ work: 40000 })
  near(wage.tax, 14098.38 + 252.07 - 2587.69 - 5645.49, 0.05)
  assert.equal(wage.health, 0)
  near(netIncome({ self: 40000 }).health, 2008)
  // loon vult het maximum, over de rest van het pensioen nog bijdrage
  near(netIncome({ work: 80000, pension: 10000 }).health, 2547 * 0.0502)
  assert.equal(netIncome({ other: 5000 }).net, 5000)
  // bedragen die meestijgen geven dezelfde koopkracht
  near(netIncome({ pension: 60000 }, { aow: 1, scale: 1.5 }).net / 1.5, netIncome({ pension: 40000 }, { aow: 1 }).net)
})

test('meer bruto is nooit minder netto', () => {
  for (const aow of [0, 0.5, 1]) for (const kind of ['pension', 'work', 'self']) {
    let prev = -1
    for (let x = 0; x <= 200000; x += 250) { const { net } = netIncome({ [kind]: x }, { aow }); assert.ok(net >= prev, `${kind} ${x} aow ${aow}`); prev = net }
  }
})

test('maanden lezen en AOW-leeftijd', () => {
  for (const t of ['5-2029', '05/2029', '2029-05', ' 5 2029 ']) assert.equal(H.parseMonth(t).value, '2029-05')
  for (const t of ['', '13-2030', '2030', '0-2030', 'juli', '7-30']) assert.ok(H.parseMonth(t).error)
  assert.equal(H.monthText(H.monthIndex('2030-12')), '2030-12')
  assert.equal(H.monthText(H.aowMonth('1960-02')), '2027-02')
  assert.equal(H.monthText(H.aowMonth('1962-02')), '2029-05')
})

test('tekort wordt ingeteerd: 24.000 is op na 12 maanden van 2.000', () => {
  const h = home([person('1950-01')]), flow = H.cashflow(h, JAN27, 24, 0)
  const r = H.steadyPath(flow, 2000, { invest: 12000, saved: 7000, fixed: 5000 }, flat)
  assert.equal(r.values[0], 24000)
  near(r.values[6], 12000)
  near(r.values[12], 0)
  assert.equal(r.empty, 12)
  near(r.years[1].short, 24000)
})

test('volgorde: betaalgeld, spaargeld, dan beleggingen; overschot naar sparen', () => {
  const flow = H.cashflow(home([person('1950-01')]), JAN27, 12, 0), wealth = { invest: 100000, saved: 12000, fixed: 12000 }
  // 12 maanden van 2.000: beleggingen blijven het hele jaar staan en groeien 10%
  near(H.steadyPath(flow, 2000, wealth, { ...flat, rate: 10 }).values.at(-1), 110000)
  const rich = H.cashflow(home([person('1950-01', line('other', 36000))]), JAN27, 12, 0)
  near(H.steadyPath(rich, 2000, { invest: 0, saved: 0, fixed: 0 }, flat).values.at(-1), 12000)
  // rood staan wordt eerst aangevuld
  near(H.steadyPath(rich, 2000, { invest: 0, saved: 5000, fixed: -1000 }, flat).values.at(-1), 16000)
})

test('geld verdwijnt niet: begin + inkomen + rendement − uitgaven − belasting = eind', () => {
  const h = home([person('1960-09', line('work', 45000, null, '2027-09'), line('aow', 14919, '2027-09'), line('pension', 12000, '2027-09')), person('1962-02', line('work', 60000, null, '2029-05'), line('aow', 14919, '2029-05'), line('pension', 20000, '2029-05'))],
    { extras: [{ id: 'x', name: 'Dak', amount: 20000, year: 2029 }] })
  for (const [first, inflation] of [[JAN27, 0], [JAN27 + 5, 2.5]]) {
    const months = H.duration(h, first), flow = H.cashflow(h, first, months, inflation), wealth = { invest: 300000, saved: 90000, fixed: 10000 }
    let before = 400000
    const r = H.steadyPath(flow, 5000, wealth, { first, rate: 5, saveRate: 1.5, tax, sigma: 0 })
    for (const y of r.years) {
      near(y.end * y.level, before + (y.income - y.spend + y.result - y.tax + y.short) * y.level, 0.05)
      before = y.end * y.level
    }
    assert.ok(r.paid > 0)
    near(r.years.find(y => y.year === 2029).spend - r.years.find(y => y.year === 2030).spend, 20000, 0.01)
  }
})

test('perioden volgen de start van AOW en pensioen', () => {
  const h = home([person('1960-09', line('aow', 14919, '2027-09')), person('1962-02', line('aow', 14919, '2029-05'))])
  const list = H.phases(h, JAN27, 120, 2)
  assert.deepEqual(list.map(p => H.monthText(p.from)), ['2027-01', '2027-09', '2029-05'])
  assert.equal(list[0].income, 0)
  near(list[1].income, 14919 * 0.9498 / 12, 0.01)
  near(list[2].income, 2 * list[1].income, 0.5)
  assert.equal(H.monthText(list[1].to), '2029-04')
  near(list[1].gap, 2000 - list[1].income)
})

test('pensioen dat niet meestijgt verliest koopkracht, AOW niet', () => {
  const of = (kind, pensionIndex) => { const f = H.cashflow(home([person('1950-01', line(kind, 12000))], { pensionIndex }), JAN27, 241, 2); return f.income.at(-1) / f.level.at(-1) }
  near(of('aow', 0), 12000 * 0.9498 / 12)
  near(of('pension', 0), 12000 * 0.9498 / 12 / 1.02 ** 20)
  near(of('pension', 2), of('aow', 0))
})

test('nieuw stelsel: verkoopwinst wordt belast, interen op inleg niet', () => {
  const first = 2029 * 12, flow = H.cashflow(home([person('1950-01')]), first, 12, 0)
  const o = { first, rate: 0, saveRate: 0, sigma: 0, tax: { ...tax, dividendrendement: 0 } }
  assert.equal(H.steadyPath(flow, 5000, { invest: 500000, saved: 0, fixed: 0 }, o).paid, 0)
  assert.ok(H.steadyPath(flow, 5000, { invest: 500000, saved: 0, fixed: 0 }, { ...o, rate: 20 }).paid > 0)
})

test('simulatie: zonder schommeling gelijk aan het vaste pad, herhaalbaar, en meer uitgeven geeft minder zekerheid', () => {
  const h = home([person('1960-09', line('aow', 14919, '2027-09'))]), months = 360, flow = H.cashflow(h, JAN27, months, 2)
  const wealth = { invest: 250000, saved: 50000, fixed: 0 }, o = { first: JAN27, rate: 5, saveRate: 1, tax, sigma: 0 }
  const fixed = H.steadyPath(flow, 2000, wealth, o), calm = H.randomPaths(flow, 2000, wealth, o, { n: 10 })
  near(calm.paths[1].at(-1), fixed.values.at(-1))
  const wild = { ...o, sigma: 15 }, a = H.randomPaths(flow, 2000, wealth, wild), b = H.randomPaths(flow, 2600, wealth, wild)
  assert.deepEqual(a, H.randomPaths(flow, 2000, wealth, wild))
  assert.ok(a.enough > b.enough && a.enough < 1 && b.enough >= 0)
  const max = H.affordable(flow, wealth, wild)
  near(H.randomPaths(flow, max, wealth, wild, { seed: 3 }).enough, 0.8, 0.06)
  // zonder schommeling is het maximum precies het bedrag dat net uitkomt
  const edge = H.affordable(flow, wealth, o)
  assert.equal(H.steadyPath(flow, edge - 10, wealth, o).empty, null)
  assert.notEqual(H.steadyPath(flow, edge + 20, wealth, o).empty, null)
})

test('opslag: controle, back-up van oudere versies en ongeldige invoer', () => {
  const data = demoState('2026-06-15').data
  assert.deepEqual(validateData(structuredClone(data)).household, data.household)
  const { household, ...old } = data
  assert.equal(validateData(old).household, null)
  assert.equal(H.missing(household), null)
  for (const spoil of [h => { h.people[0].born = '1960' }, h => { h.people.push(h.people[0], h.people[0]) }, h => { h.people[0].incomes[0].kind = 'x' },
    h => { h.people[0].incomes[0].amount = -1 }, h => { h.until = 200 }, h => { h.iban = 'x' }, h => { h.extras[0].year = '2030' }]) {
    const bad = structuredClone(data)
    spoil(bad.household)
    assert.throws(() => validateData(bad))
  }
})
