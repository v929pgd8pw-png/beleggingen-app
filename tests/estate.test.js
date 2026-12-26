import test from 'node:test'
import assert from 'node:assert/strict'
import { INHERITANCE, inheritanceTax, netIncome, partnerExemption, lifeFactor } from '../src/app/rules.js'
import { afterDeath, deathMonth, defaultEstate, firstEstate, lacksWill, scenario, secondEstate } from '../src/app/estate.js'
import { cashflow, defaultHousehold, monthIndex, phases, steadyPath } from '../src/app/household.js'
import { taxSettings, defaultForecast } from '../src/app/projection.js'
import { validateData } from '../src/storage/validate.js'
import { emptyData } from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const FIRST = 2027 * 12, line = (kind, amount, from = null, to = null) => ({ id: kind, kind, amount, from, to })
const house = () => ({ ...defaultHousehold(), fixed: 1000, living: 1000, until: 90, pensionIndex: 0, people: [
  { name: 'A', born: '1958-09', incomes: [line('aow', 14919), line('pension', 20000)] },
  { name: 'B', born: '1962-02', incomes: [line('work', 30000, null, '2029-05'), line('aow', 14919, '2029-05')] }] })
const t = partner => taxSettings({ tax: { ...defaultForecast().tax, partner } }, 0)
const options = (rate = 0) => ({ first: FIRST, rate, saveRate: 0, sigma: 10, tax: t(true), singleTax: t(false) })
const facts = { year: 2027, level: 1, age: 64, pension: 0, inflation: 0 }, e = extra => ({ ...defaultEstate(), kids: 2, funeral: 0, ...extra })

test('erfbelasting: vrijstelling, twee tarieven en een vaste grens tot en met 2031', () => {
  assert.equal(inheritanceTax(26912, 26912), 0)
  near(inheritanceTax(26912 + 158669 + 1000, 26912), 15866.9 + 200)
  near(inheritanceTax(300000, 0, 2031, 2), inheritanceTax(300000, 0, 2027, 2))
  assert.ok(inheritanceTax(300000, 0, 2032, 2) < inheritanceTax(300000, 0, 2031, 2))
})
test('partnerpensioen: rekenvoorbeelden van de Belastingdienst en ABN AMRO', () => {
  near(INHERITANCE.partner - partnerExemption(12000, 64), 42000)
  near(INHERITANCE.partner - partnerExemption(35000, 64), 122500)
  assert.equal(partnerExemption(1e6, 64), INHERITANCE.minimum)
  assert.deepEqual([19, 20, 43, 54, 55, 64, 65, 74, 75, 86, 90].map(lifeFactor), [16, 15, 13, 12, 11, 10, 8, 7, 5, 3, 2])
})
test('wettelijke verdeling: met de hand nagerekend', () => {
  // 900.000 samen: erfenis 450.000, elk kind 150.000 tegoed; vruchtgebruik 6% x 10 = 60%
  const r = firstEstate(e(), 0, 900000, facts)
  assert.equal(r.estate, 450000)
  near(r.received, 150000 + 180000)
  assert.equal(r.partnerTax, 0)
  near(r.kidTax, 2 * (60000 - 26912) * 0.1)
  near(r.claims, 300000 - r.kidTax)
  near(firstEstate(e({ interest: 6 }), 0, 900000, facts).kidTax, 2 * (150000 - 26912) * 0.1)
})
test('testament, eigendom, huis en geen kinderen', () => {
  const all = firstEstate(e({ will: 'partner' }), 0, 2000000, facts)
  near(all.partnerTax, 15043.6); assert.equal(all.claims, 0)
  near(firstEstate(e({ will: 'share', kidsShare: 20 }), 0, 900000, facts).gross, 90000)
  const own = e({ marriage: 'separate', own: 30, home: 400000, mortgage: 100000 })
  assert.deepEqual([0, 1].map(w => Math.round(firstEstate(own, w, 700000, facts).estate)), [300000, 700000])
  assert.equal(firstEstate(e({ kids: 0 }), 0, 900000, facts).kidTax, 0)
  assert.equal(firstEstate(e({ mortgage: 5e6 }), 0, 1000, facts).estate, 0)
  assert.ok(lacksWill(e({ marriage: 'living' })) && !lacksWill(e({ marriage: 'living', will: 'partner' })))
})
test('tweede overlijden: tegoed gaat er eerst af, rente vergroot het', () => {
  const f = { year: 2027, level: 1, years: 10, inflation: 0 }, r = secondEstate(e(), 800000, 300000, f)
  assert.equal(r.estate, 500000)
  near(r.tax, 2 * (15866.9 + (250000 - 26912 - 158669) * 0.2))
  near(r.total, 800000 - r.tax)
  near(secondEstate(e({ interest: 6 }), 800000, 300000, f).claims, 300000 * 1.06 ** 10)
  assert.equal(secondEstate(e(), 100000, 300000, f).estate, 0)
  assert.equal(secondEstate(e(), -50, 0, f).total, 0)
})
test('inkomen na overlijden: AOW alleenstaand, partnerpensioen in twee delen, loon van de ander blijft', () => {
  const h = house(), at = monthIndex('2028-07'), pensions = [{ before: [1, 1], after: [5000, 4000] }, null]
  const b = afterDeath(h, e({ pensions }), 0, at)
  assert.deepEqual(b.people[1].incomes.map(i => [i.kind, Math.round(i.amount), i.from, i.to]), [['work', 30000, null, '2029-05'], ['aow', 21715, '2029-05', null], ['pension', 5000, '2028-07', '2029-05'], ['pension', 4000, '2029-05', null]])
  const a = afterDeath(h, e(), 1, at)
  assert.deepEqual(a.people[0].incomes.map(i => [i.kind, Math.round(i.amount), i.from, i.to]), [['aow', 14919, null, '2028-07'], ['aow', 21715, '2028-07', null], ['pension', 20000, null, null]])
  assert.equal(h.people[0].incomes.length, 2, 'invoer onveranderd')
  const list = phases(a, FIRST, 120, 0)
  assert.deepEqual(list.map(p => [p.from, Math.round(p.spend)]), [[FIRST, 2000], [at, 1400]])
  const only = { ...h, people: [{ ...h.people[0], incomes: [line('aow', 14919)] }, h.people[1]] }
  near(phases(afterDeath(only, e(), 1, at), FIRST, 120, 0).at(-1).income, netIncome({ pension: 21714.8 }, { aow: 1, single: true }).net / 12, 0.1)
})
test('verloop: geen geld verdwijnt en de kosten vallen in de maand van overlijden', () => {
  const at = deathMonth(2030, FIRST), wealth = { invest: 500000, saved: 100000, fixed: 5000 }, est = e({ funeral: 8000, home: 300000 })
  const r = scenario(house(), est, 0, at, wealth, options(), 0), y = r.steady.years
  const total = y.reduce((s, x) => s + x.income - x.spend - x.once - x.tax + x.result + x.short, 0)
  near(r.steady.values.at(-1), 605000 + total, 0.5)
  near(y.find(x => x.year === 2030).once, r.first.cost, 0.5)
  assert.equal(y.filter(x => x.once).length, 1)
  near(r.first.cost, r.first.funeral + r.first.kidTax + r.first.partnerTax)
  near(r.second.total, r.second.all - r.second.funeral - r.second.tax)
  assert.ok(r.second.claims <= r.first.claims + 0.01)
  assert.equal(r.now.from, at); assert.ok(r.before.from < at)
  const c = r.chances(0); assert.ok(c.enough >= 0 && c.enough <= 1)
})
test('randen: te laat overlijden, dit jaar overlijden, uitkomst zonder overlijden onveranderd', () => {
  assert.equal(scenario(house(), e(), 0, deathMonth(2060, FIRST), { invest: 1, saved: 0, fixed: 0 }, options(), 2).error, 'late')
  assert.equal(deathMonth(2027, 2027 * 12 + 9), 2027 * 12 + 10)
  const flow = cashflow(house(), FIRST, 240, 2), w = { invest: 1e5, saved: 1e4, fixed: 0 }, { part, ...old } = flow
  assert.ok(part.every(x => x === 1))
  assert.deepEqual(steadyPath(flow, 2000, w, options(3)), steadyPath(old, 2000, w, options(3)))
})
test('opslag: ontbreken mag, foute waarden niet', () => {
  const d = emptyData(), { estate, ...old } = d
  assert.equal(validateData(old).estate, null)
  const demo = demoState().data
  assert.deepEqual(validateData(demo).estate, demo.estate)
  for (const bad of [{ kids: 1.5 }, { kids: 21 }, { will: 'x' }, { who: 2 }, { share: 10 }, { pensions: [null] }, { interest: 3 }, { extra: 1 }]) assert.throws(() => validateData({ ...d, estate: { ...defaultEstate(), ...bad } }))
})
