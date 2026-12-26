import test from 'node:test'
import assert from 'node:assert/strict'
import { compareGift, defaultGift, giftPlan, giftTax, givesNothing, safeYearly } from '../src/app/gift.js'
import { deathMonth, defaultEstate, scenario } from '../src/app/estate.js'
import { defaultHousehold } from '../src/app/household.js'
import { defaultForecast, taxSettings } from '../src/app/projection.js'
import { validateData } from '../src/storage/validate.js'
import { emptyData } from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const FIRST = 2027 * 12, line = (kind, amount) => ({ id: kind, kind, amount, from: null, to: null })
const house = { ...defaultHousehold(), fixed: 1000, living: 1500, until: 90, pensionIndex: 0, people: [
  { name: 'A', born: '1955-09', incomes: [line('aow', 14919), line('pension', 9000)] }, { name: 'B', born: '1957-02', incomes: [line('aow', 14919)] }] }
const t = partner => taxSettings({ tax: { ...defaultForecast().tax, partner } }, 0), o = { first: FIRST, rate: 0, saveRate: 0, sigma: 10, tax: null, singleTax: null }
const taxed = { ...o, rate: 4, tax: t(true), singleTax: t(false) }
const e = { ...defaultEstate(), kids: 2, funeral: 0 }, wealth = { invest: 900000, saved: 50000, fixed: 0 }, at = deathMonth(2035, FIRST), g = x => ({ ...defaultGift(), ...x })
const flat = { first: FIRST, months: 36, deaths: [], level: new Float64Array(36).fill(1), inflation: 0 }

test('schenkbelasting: jaarlijks, eenmalig en boven de grens', () => {
  assert.equal(giftTax(7088, false), 0)
  near(giftTax(10000, false), 291.2)
  assert.equal(giftTax(33991, true), 0)
  near(giftTax(200000, false), 15866.9 + (200000 - 7088 - 158669) * 0.2)
  near(giftTax(7088 * 1.02, false, 2028, 2), 0)
})
test('schenkplan: januari, jaren, eenmalig in plaats van jaarlijks en 180 dagen', () => {
  const p = giftPlan(g({ yearly: 1000, from: 2028, once: 40000, onceYear: 2028, big: 1 }), 3)(flat)
  assert.deepEqual(p.list.map(x => [x.n, x.amount]), [[12, 123000], [24, 3000]])
  near(p.list[0].tax, (41000 - 33991) * 0.1 + 2 * (41000 - 7088) * 0.1)
  assert.equal(giftPlan(g({ yearly: 1000, to: 2027 }), 1)(flat).list.length, 1)
  assert.deepEqual(giftPlan(g({ yearly: 10 }), 1)({ ...flat, first: FIRST + 9 }).list.map(x => x.n), [0, 3, 15, 27])
  const near180 = giftPlan(g({ yearly: 10, once: 5 }), 1)({ ...flat, deaths: [FIRST + 5] })
  assert.deepEqual([near180.skipped, near180.list.length], [true, 2])
  assert.equal(giftPlan(g({ yearly: 10 }), 1)({ ...flat, deaths: [FIRST + 6] }).list.length, 3)
  assert.ok(givesNothing(g()) && givesNothing(g({ yearly: 0 })) && !givesNothing(g({ once: 1 })))
})
test('zonder schenken is het verloop gelijk aan Overlijden', () => {
  const c = compareGift(house, e, g(), 0, at, wealth, taxed, 2), r = scenario(house, e, 0, at, wealth, taxed, 2)
  assert.deepEqual(c.without.run.steady, r.steady)
  assert.deepEqual(c.with.run.steady, r.steady)
  near(c.with.sum.kids, c.without.sum.kids)
})
test('zonder rendement en box 3 is het voordeel precies de bespaarde belasting', () => {
  for (const x of [{ yearly: 5000 }, { yearly: 12000, to: 2032 }, { once: 100000, big: 2 }]) {
    const { without: a, with: b } = compareGift(house, e, g(x), 0, at, wealth, o, 0)
    assert.equal(b.run.steady.empty, null)
    near(b.sum.kids - a.sum.kids, a.sum.tax - b.sum.tax, 0.5)
    near(a.sum.end - b.sum.end - b.sum.gifts, b.sum.estateTax - a.sum.estateTax + (a.run.second.tax - b.run.second.tax), 0.5)
  }
})
test('te veel schenken: kans daalt en schenken stopt als het geld op is, zonder die schenkingen als tekort te tellen', () => {
  const rich = { ...house, fixed: 500, living: 1000 }, c = compareGift(rich, e, g({ yearly: 60000 }), 0, at, wealth, o, 0), b = c.with
  assert.ok(b.stopped !== null && b.sum.list.length > 0 && b.sum.list.every(x => x.n < b.stopped))
  assert.equal(b.sum.short, 0)
  assert.equal(b.run.steady.empty, null)
  near(b.sum.kids - c.without.sum.kids, c.without.sum.tax - b.sum.tax, 0.5)
  assert.ok(b.chances(0, 300).enough < c.without.chances(0, 300).enough)
})
test('eigen tekort na te veel schenken blijft zichtbaar', () => {
  const { without: a, with: b } = compareGift({ ...house, living: 3000 }, e, g({ once: 400000 }), 0, at, wealth, o, 0)
  assert.equal(a.sum.short, 0)
  assert.ok(b.sum.short > 0 && b.stopped === null && b.sum.list.length === 1)
})
test('veilig bedrag: haalbaar in beide volgordes, iets meer niet, en nul als het zonder schenken al niet kan', () => {
  const safe = safeYearly(house, e, g(), at, wealth, taxed, 2), chance = y => Math.min(...[0, 1].map(w => scenario(house, e, w, at, wealth, taxed, 2, giftPlan(g({ yearly: y }), 2)).chances(0, 400).enough))
  assert.ok(safe > 0 && chance(safe) >= 0.8 && chance(safe * 1.05 + 200) < 0.8)
  assert.equal(safeYearly({ ...house, living: 9000 }, e, g(), at, wealth, taxed, 2), 0)
})
test('te laat overlijden en opslag', () => {
  assert.equal(compareGift(house, e, g({ yearly: 1 }), 0, deathMonth(2060, FIRST), wealth, o, 0).error, 'late')
  const d = emptyData(), { gift, ...old } = d
  assert.equal(validateData(old).gift, null)
  const demo = demoState().data
  assert.deepEqual(validateData(demo).gift, demo.gift)
  for (const bad of [{ yearly: -1 }, { big: 1.5 }, { from: 'x' }, { grow: 1 }, { meer: 1 }]) assert.throws(() => validateData({ ...d, gift: g(bad) }))
})
