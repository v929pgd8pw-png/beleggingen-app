import test from 'node:test'
import assert from 'node:assert/strict'
import { freeYear, goalOptions, mayRaise, resolveGoals } from '../src/app/goals.js'
import { compareGift, defaultGift, giftPlan, giftTax } from '../src/app/gift.js'
import { deathMonth, defaultEstate } from '../src/app/estate.js'
import { defaultHousehold } from '../src/app/household.js'
import { validateData } from '../src/storage/validate.js'
import { emptyData } from '../src/app/model.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const goal = x => ({ id: 'a', name: 'Huis', child: 0, amount: 40000, year: 2030, purpose: 'free', born: null, used: false, method: null, ...x })
const c = { start: 2027, inflation: 0, raised: false, given: () => 0, base: () => false }, g = x => ({ ...defaultGift(), ...x })
const byId = list => Object.fromEntries(list.map(o => [o.id, o]))

test('schenkdoel: met de hand nagerekend, netto voor het kind', () => {
  const o = goalOptions(goal(), c), x = byId(o)
  assert.deepEqual(o.map(v => v.id), ['spread', 'lump'])
  near(x.lump.total, (40000 - 708.8) / 0.9); near(x.lump.tax, 3656.89)
  near(x.spread.total, (40000 - 2835.2) / 0.9); near(x.spread.tax, 1294.22)
  for (const v of o) { near(v.total - v.tax, 40000); near(v.pays.reduce((t, p) => t + p.amount, 0), v.total) }
  const r = goalOptions(goal({ born: 1995 }), c)
  assert.equal(r[0].id, 'spread-raised'); near(r[0].tax, 0); assert.equal(r[0].pays.find(p => p.raised).year, 2027)
  near(byId(r)['lump-raised'].tax, (40000 - 33991) * 0.1 / 0.9)
  // past het binnen de jaarlijkse vrijstelling, dan blijft het eenmalige recht bewaard
  assert.equal(goalOptions(goal({ born: 1995, amount: 20000 }), c)[0].id, 'spread')
  assert.equal(goalOptions(goal({ amount: 5000 }), c)[0].id, 'lump')
  assert.equal(freeYear(goal(), c), 2032)
})
test('schenkdoel: geen willekeurige verdeling over de jaren is goedkoper', () => {
  let seed = 7
  const rand = () => (seed = seed * 48271 % 2147483647) / 2147483647, given = y => y === 2028 ? 3000 : 0
  for (const amount of [15000, 60000, 900000]) {
    const best = byId(goalOptions(goal({ amount }), { ...c, given })).spread, years = [2027, 2028, 2029, 2030]
    for (let i = 0; i < 400; i++) {
      const w = years.map(rand), s = w.reduce((t, v) => t + v, 0), tax = years.reduce((t, y, k) => t + giftTax(given(y) + best.total * w[k] / s, false, y) - giftTax(given(y), false, y), 0)
      assert.ok(tax >= best.tax - 0.01, `${amount}: ${tax} < ${best.tax}`)
    }
  }
})
test('eenmalige vrijstelling: leeftijd, studie en maar één keer per kind', () => {
  assert.deepEqual([18, 19, 39, 40].map(a => mayRaise(goal({ born: 2027 - a }), 2027)), [false, true, true, false])
  assert.equal(mayRaise(goal({ born: 1995, used: true }), 2027), false)
  const s = goalOptions(goal({ born: 2005, purpose: 'study', amount: 70000 }), c)
  near(s[0].tax, 0); assert.equal(s[0].pays.find(p => p.raised).raised, 'study')
  const two = resolveGoals([goal({ born: 1995 }), goal({ id: 'b', born: 1995 }), goal({ id: 'c', child: 1, born: 1995 }), goal({ id: 'd', child: 2 }), goal({ id: 'e', year: 2020 })], g(), 2, 2027, 0)
  assert.deepEqual(two.map(x => [x.blocked ?? null, !!x.problem]), [[false, false], [true, false], [false, false], [null, true], [null, true]])
  assert.ok(two[1].chosen.tax > 1294, 'vrijstellingen van dit kind zijn al gebruikt')
  assert.equal(resolveGoals([goal({ born: 1995 })], g({ once: 100, big: 1 }), 2, 2027, 0)[0].blocked, true)
})
test('schenkplan rekent dezelfde belasting als de vergelijking, ook naast vaste schenkingen', () => {
  const base = g({ yearly: 3000, once: 9000, onceYear: 2028, big: 1 }), flat = { first: 2027 * 12, months: 60, deaths: [], level: new Float64Array(60).fill(1), inflation: 0 }
  const goals = resolveGoals([goal({ born: 1995 }), goal({ id: 'b', child: 1, born: 1995 }), goal({ id: 'c', child: 1, amount: 9000, year: 2029 })], base, 2, 2027, 0), sum = (l, k) => l.reduce((t, x) => t + x[k], 0)
  const without = giftPlan(base, 2)(flat).list, all = giftPlan(base, 2, Infinity, goals)(flat).list
  near(sum(all, 'tax') - sum(without, 'tax'), goals.reduce((t, x) => t + x.chosen.tax, 0))
  near(sum(all, 'amount') - sum(without, 'amount'), goals.reduce((t, x) => t + x.chosen.total, 0))
  near(sum(all, 'forGoals'), 89000)
})
test('doelen in het hele verloop: voordeel is precies de bespaarde belasting', () => {
  const line = (kind, amount) => ({ id: kind, kind, amount, from: null, to: null })
  const house = { ...defaultHousehold(), fixed: 1000, living: 1500, until: 90, pensionIndex: 0, people: [{ name: 'A', born: '1955-09', incomes: [line('aow', 14919), line('pension', 9000)] }, { name: 'B', born: '1957-02', incomes: [line('aow', 14919)] }] }
  const e = { ...defaultEstate(), kids: 2, funeral: 0 }, o = { first: 2027 * 12, rate: 0, saveRate: 0, sigma: 10, tax: null, singleTax: null }
  const r = compareGift(house, e, g(), 0, deathMonth(2035, o.first), { invest: 900000, saved: 50000, fixed: 0 }, o, 0, resolveGoals([goal({ amount: 90000 })], g(), 2, 2027, 0))
  near(r.with.sum.kids - r.without.sum.kids, r.without.sum.tax - r.with.sum.tax, 0.5)
  assert.ok(r.with.sum.giftTax > 0)
})
test('schenkdoelen in de opslag', () => {
  const { goals, ...old } = emptyData()
  assert.deepEqual(validateData(old).goals, [])
  assert.deepEqual(validateData({ ...old, goals: [goal()] }).goals, [goal()])
  for (const bad of [{ child: -1 }, { purpose: 'x' }, { method: 'x' }, { used: 1 }, { amount: -1 }]) assert.throws(() => validateData({ ...old, goals: [goal(bad)] }))
})
