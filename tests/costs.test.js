import test from 'node:test'
import assert from 'node:assert/strict'
import { costsByMonth, splitPath, wealthPath, wealthTax } from '../src/app/savings.js'
import { defaultForecast, netSimulate, simulate, taxSettings } from '../src/app/projection.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const save = { start: 10000, rate: 2, pay: 100, fixed: 2000 }, base = { start: 100000, years: 10, rate: 6, pay: 500, save }
const at = list => { const c = new Float64Array(121); for (const [n, v] of list) c[n] = v; return c }

test('grote uitgaven: maand, inflatie, voorbij en na de looptijd', () => {
  const c = costsByMonth([{ amount: 1000, year: 2027 }, { amount: 500, year: 2026 }, { amount: 9, year: 2020 }, { amount: 7, year: 2040 }], '2026-12-26', 5, 2)
  assert.deepEqual([...c].map((v, n) => [n, v]).filter(x => x[1]).map(x => x[0]), [1, 7])
  near(c[7], 1000 * 1.02 ** (7 / 12))
  assert.equal(costsByMonth([{ amount: 7, year: 2040 }], '2026-12-26', 5, 2), null)
})
test('uitgaven gaan van betaalgeld, dan spaargeld, dan beleggingen; er verdwijnt niets', () => {
  const costs = at([[3, 5000], [20, 40000]]), zero = { ...base, rate: 0, save: { ...save, rate: 0 }, costs }, p = splitPath(zero)
  near(p.total.at(-1), 112000 + 600 * 120 - 45000)
  assert.deepEqual([p.fixed[3], p.saved[3], p.draws[3]], [0, 7300, 0])
  near(p.draws[20], 40000 - 9000)
  assert.deepEqual(splitPath({ ...base, costs: null }).total.map(Math.round), wealthPath(100000, 10, 6, 500, save).values.map(Math.round))
  near(splitPath({ ...base, costs }).total.at(-1), wealthPath(100000, 10, 6, 500, save, { costs }).values.at(-1))
})
test('simulatie zonder schommeling is gelijk aan het vaste pad, met belasting in beide stelsels', () => {
  const costs = at([[3, 5000], [20, 40000], [50, 60000]]), tax = taxSettings({ tax: { ...defaultForecast().tax, used: 50000 } }, 2)
  for (const start_nieuw of [2028, 2060]) {
    const o = { tax: { ...tax, start_nieuw }, startYear: 2027, inflation: 2, index: true, costs }, v = wealthPath(100000, 10, 6, 500, save, o)
    const mc = netSimulate({ start: 100000, years: 10, pay: 500, vol: 0, annual: 6, n: 4, ...o, save, taxOf: wealthTax })
    near(mc.paths[1].at(-1), v.values.at(-1), 0.05)
    assert.ok(v.paid > 0 && v.short === 0)
  }
  // verkoop met winst wordt in het nieuwe stelsel belast
  const o = { tax: { ...tax, start_nieuw: 2027, dividendrendement: 0 }, startYear: 2027 }, none = { start: 0, rate: 0, pay: 0, fixed: 0 }
  near(wealthPath(100000, 1, 10, 0, none, { ...o, costs: at([[12, 55000]]) }).paid, (5000 - 1800) * 0.355)
})
test('te weinig geld: tekort in het vaste pad en een kans in de simulatie', () => {
  const costs = at([[12, 200000]]), p = splitPath({ ...base, costs }), input = { start: 100000, years: 10, pay: 500, annual: 6, draws: p.draws }
  assert.equal(p.invest[12], 0)
  assert.ok(wealthPath(100000, 10, 6, 500, save, { costs }).short > 60000)
  assert.equal(simulate({ ...input, vol: 0, n: 10 }).broke, 1)
  const some = simulate({ ...input, vol: 0.2, n: 2000, draws: at([[60, 150000]]) }).broke
  assert.ok(some > 0.05 && some < 0.95)
  assert.equal(simulate({ ...input, vol: 0, n: 10, draws: at([[60, 1000]]) }).loss, 0)
})
