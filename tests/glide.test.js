import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSUMED, blend, defaultMix, glideOf, glidePlan, mixView, setMix } from '../src/app/mix.js'
import { cashflow, defaultHousehold, earns, randomPaths, steadyPath, switched, workUntil } from '../src/app/household.js'
import { defaultForecast, resultTax, taxSettings } from '../src/app/projection.js'
import { scenario, defaultEstate, deathMonth } from '../src/app/estate.js'
import { emptyData } from '../src/app/model.js'
import { validateData } from '../src/storage/validate.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const first = 2027 * 12, flat = { stockRate: 0, stockSigma: 0, bondRate: 0, bondSigma: 0, link: 0 }, tax = taxSettings(defaultForecast(), 2)
const flow = (months, income = 0) => ({ income: new Float64Array(months).fill(income), level: new Float64Array(months).fill(1), extra: new Float64Array(months), part: new Float64Array(months).fill(1) })
const all = { invest: 100000, saved: 0, fixed: 0 }, o = { first, rate: 0, sigma: 0, saveRate: 0, tax: null }

test('verdeling per jaar loopt in gelijke stappen van nu naar later', () => {
  const p = glidePlan(0.6, 0.2, { from: 2028, until: 2031, cost: 0.2, used: ASSUMED })
  assert.deepEqual([p.start, p.list.map(y => Math.round(y.x * 100))], [2028, [60, 50, 40, 30, 20]])
  near(Math.expm1(p.list[4].log * 12) * 100, blend(0.2, ASSUMED).rate, 1e-9); near(p.list[4].sigma * Math.sqrt(12) * 100, blend(0.2, ASSUMED).sigma, 1e-9)
  assert.equal(glidePlan(1, 0, { from: 2030, until: 2028, cost: 0, used: flat }).list.length, 2)
})
test('omzetten: opnames gaan eerst van de soort die minder moet worden', () => {
  near(switched(0.8, 0.7, 100000, 0), 10000, 1e-6)
  // 88.000 in aandelen, 10.000 opgenomen: 78.000 over, doel 70.000
  near(switched(0.8, 0.7, 100000, 10000), 8000, 1e-6)
  // 77.000 in obligaties, 10.000 opgenomen: 67.000 over, doel 60.000
  near(switched(0.3, 0.4, 100000, 10000), -7000, 1e-6)
  assert.equal(switched(0.5, 0.49, 100000, 50000), 0); assert.equal(switched(0.5, 0.5, 100000, 500), 0)
})
test('kosten met de hand nagerekend; er verdwijnt verder niets', () => {
  const plan = glidePlan(1, 0, { from: 2027, until: 2028, cost: 1, used: flat }), r = steadyPath(flow(36), 0, all, { ...o, plan })
  assert.deepEqual(r.years.map(y => [y.moved, y.fee]).map(l => l.map(v => Math.round(v * 100) / 100)), [[50000, 500], [49750, 497.5], [0, 0]])
  near(r.values.at(-1), 99002.5)
  const spent = steadyPath(flow(36), 500, all, { ...o, plan }), fees = spent.years.reduce((t, y) => t + y.fee, 0)
  near(spent.values.at(-1), 100000 - 36 * 500 - fees)
})
test('nieuw stelsel: omzetten maakt de koerswinst belast, en maar één keer', () => {
  const used = { ...flat, stockRate: 10 }, now = { ...tax, start_nieuw: 2027, dividendrendement: 0 }, plan = glidePlan(1, 0, { from: 2027, until: 2027, cost: 0, used })
  const due = resultTax(10000, now), r = steadyPath(flow(24), 0, all, { ...o, rate: 10, tax: now, plan })
  assert.ok(due > 1000); near(r.years[0].tax, due); near(r.years[1].tax, 0); near(r.values.at(-1), 110000 - due)
  near(steadyPath(flow(24), 0, all, { ...o, rate: 10, tax: now }).paid, 0)
  // oud stelsel: omzetten zelf kost geen belasting
  const old = { ...tax, start_nieuw: 2060 }
  near(steadyPath(flow(12), 0, all, { ...o, rate: 10, tax: old, plan }).paid, steadyPath(flow(12), 0, all, { ...o, rate: 10, tax: old }).paid)
})
test('een gelijkblijvend plan geeft precies dezelfde uitkomst als geen plan', () => {
  const b = blend(0.6, ASSUMED), plan = glidePlan(0.6, 0.6, { from: 2027, until: 2030, cost: 1, used: ASSUMED })
  for (const t of [tax, { ...tax, start_nieuw: 2027 }]) {
    const x = { ...o, ...b, tax: t }, f = flow(240)
    near(steadyPath(f, 400, all, x).values.at(-1), steadyPath(f, 400, all, { ...x, plan }).values.at(-1), 1e-6)
    const [p, q] = [randomPaths(f, 400, all, x, { n: 200 }), randomPaths(f, 400, all, { ...x, plan }, { n: 200 })]
    assert.equal(p.enough, q.enough); near(p.paths[2].at(-1), q.paths[2].at(-1), 1e-4)
  }
})
test('afbouwen maakt de band smaller en werkt ook na een overlijden', () => {
  const plan = glidePlan(1, 0.2, { from: 2027, until: 2036, cost: 0.2, used: ASSUMED }), x = { ...o, ...blend(1, ASSUMED), tax }
  const [a, b] = [{}, { plan }].map(q => randomPaths(flow(240), 200, all, { ...x, ...q }, { n: 1000 }).paths.map(p => p.at(-1)))
  assert.ok(b[2] - b[0] < (a[2] - a[0]) * 0.8 && b[1] < a[1])
  const line = (kind, amount) => ({ id: kind, kind, amount, from: null, to: null })
  const h = { ...defaultHousehold(), fixed: 1000, living: 1500, until: 90, people: ['1955-09', '1957-02'].map(born => ({ name: '', born, incomes: [line('aow', 14919)] })) }, e = { ...defaultEstate(), kids: 2 }
  const s = q => scenario(h, e, 0, deathMonth(2035, first), { ...all, invest: 5e5 }, { ...x, singleTax: tax, ...q }, 2)
  assert.ok(s({ plan }).steady.values.at(-1) < s({}).steady.values.at(-1))
  assert.ok(Number.isFinite(s({ plan }).chances(0, 50).enough))
})
test('keuze voor later: standaardjaren, geen plan zonder keuze, en opslag', () => {
  const view = patch => mixView(setMix(emptyData(), { shares: 60, ...patch }), '2026-12-26')
  assert.equal(glideOf(view({}), 2027).plan, null); assert.equal(glideOf(view({ later: 60 }), 2027).plan, null)
  const g = glideOf(view({ later: 20 }), 2027); assert.deepEqual([g.from, g.until, g.cost, g.plan.list.length], [2027, 2036, 0.2, 11])
  const past = glideOf(view({ later: 20, from: 2020, until: 2022, cost: 0 }), 2027); assert.deepEqual([past.from, past.until, past.cost], [2027, 2027, 0])
  const { later, from, until, cost, ...old } = defaultMix()
  assert.deepEqual(validateData({ ...emptyData(), mix: old }).mix, defaultMix(), 'gegevens van 0.19.0')
  for (const bad of [{ later: 101 }, { from: 2027.5 }, { cost: 9 }, { cost: 'x' }]) assert.throws(() => validateData({ ...emptyData(), mix: { ...defaultMix(), ...bad } }))
})
test('werken tot het pensioen, en uitgaven stijgen met de inflatie', () => {
  const p = (born, ...incomes) => ({ name: '', born, incomes }), i = (kind, from) => ({ id: kind, kind, amount: 1, from, to: null })
  assert.equal(workUntil(p('1970-05'), first), 2037 * 12 + 7)
  assert.equal(workUntil(p('1970-05', i('aow', '2037-08'), i('pension', '2035-01')), first), 2035 * 12)
  assert.equal(workUntil(p('1955-05'), first), null); assert.equal(workUntil(p('1970-05', i('pension', null)), first), null)
  assert.equal(earns(p('1970-05', i('aow', '2037-08')), first), false); assert.equal(earns(p('1970-05', i('work', null)), first), true)
  const h = { ...defaultHousehold(), fixed: 1000, living: 0, people: [p('1970-05', i('other', null))] }, f = cashflow(h, first, 24, 3)
  near(f.level[0], 1, 1e-12); near(f.level[12], 1.03, 1e-12)
  near(steadyPath({ ...f, income: new Float64Array(24) }, 1000, all, o).values.at(-1) * 1.03, 100000 - 12000 - 12360, 1e-6)
})
