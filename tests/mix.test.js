import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSUMED, assumptions, blend, defaultMix, holdings, kindFromName, mixInGrowth, mixInPension, mixView, setKind, setMix } from '../src/app/mix.js'
import { randomPaths, cashflow, defaultHousehold } from '../src/app/household.js'
import { generator } from '../src/app/projection.js'
import { demoState } from '../src/app/demo.js'
import { emptyData } from '../src/app/model.js'
import { validateData } from '../src/storage/validate.js'

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
const today = '2026-12-26', demo = () => demoState(today).data

test('verdeling: uitersten zijn precies de aannames, ertussen met de hand nagerekend', () => {
  const one = blend(1, ASSUMED), none = blend(0, ASSUMED), mid = blend(0.6, ASSUMED)
  near(one.rate, 5.4, 1e-9); near(one.sigma, 18, 1e-9); near(none.rate, 3.5, 1e-9); near(none.sigma, 5.8, 1e-9)
  // variantie: 0,108² + 0,0232² + 2·0,2·0,108·0,0232 = 0,01320448
  near(mid.sigma, Math.sqrt(0.01320448) * 100, 1e-6)
  // 0,6·(ln 1,054 + 0,0162) + 0,4·(ln 1,035 + 0,001682) − 0,00660224
  near(mid.rate, (Math.exp(0.6 * (Math.log(1.054) + 0.0162) + 0.4 * (Math.log(1.035) + 0.001682) - 0.00660224) - 1) * 100, 1e-6)
  near(blend(0.5, { ...ASSUMED, link: 1 }).sigma, 11.9, 1e-9)
})
test('één gemengde belegging is gelijk aan twee soorten die elke maand worden bijgesteld', () => {
  const x = 0.6, b = blend(x, ASSUMED), rand = generator(3), months = 120, n = 4000, logs = []
  const normal = () => Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand())
  const m = (r, s, z) => Math.exp(Math.log1p(r / 100) / 12 + s / 100 / Math.sqrt(12) * z)
  for (let k = 0; k < n; k++) {
    let v = 1
    for (let i = 0; i < months; i++) { const z = normal(), y = ASSUMED.link * z + Math.sqrt(1 - ASSUMED.link ** 2) * normal(); v *= x * m(5.4, 18, z) + (1 - x) * m(3.5, 5.8, y) }
    logs.push(Math.log(v))
  }
  const mean = logs.reduce((t, v) => t + v, 0) / n, sd = Math.sqrt(logs.reduce((t, v) => t + (v - mean) ** 2, 0) / n)
  near(mean, Math.log1p(b.rate / 100) * 10, 0.02); near(sd, b.sigma / 100 * Math.sqrt(10), 0.012)
})
test('minder aandelen geeft een smallere band en een lagere middelste uitkomst', () => {
  const h = { ...defaultHousehold(), fixed: 1000, living: 1000, people: [{ name: '', born: '1956-01', incomes: [{ id: 'a', kind: 'other', amount: 24000, from: null, to: null }] }] }
  const first = 2027 * 12, flow = cashflow(h, first, 240, 0), at = x => randomPaths(flow, 2000, { invest: 1e5, saved: 0, fixed: 0 }, { first, saveRate: 0, tax: null, ...blend(x, ASSUMED) }, { n: 2000 }).paths.map(p => p.at(-1))
  const [a, b] = [at(1), at(0.2)]
  assert.ok(b[2] - b[0] < (a[2] - a[0]) / 2 && b[1] < a[1] && b[0] > a[0])
})
test('soort uit rapport, naam, index en eigen keuze; onbekend blijft onbekend', () => {
  for (const name of ['iShares Core Global Aggregate Bond', 'Vanguard EUR Eurozone Government Bond', 'Xtrackers II EUR Overnight Rate Swap', 'Voorbeeld Obligatiefonds', 'Demo Rentefonds']) assert.equal(kindFromName(name), 'bond', name)
  for (const name of ['Vanguard FTSE All-World', 'Bondora Tech', 'iShares Physical Gold', '']) assert.equal(kindFromName(name), null, name)
  const bare = () => ({ ...demo(), splits: {} })
  assert.equal(holdings(demo(), today).find(p => p.name.includes('Opkomende')).autoFrom, 'split')
  const list = holdings(bare(), today), by = text => list.find(p => p.name.includes(text))
  assert.equal(by('Obligatiefonds').kind, 'bond'); assert.equal(by('Demo Rentefonds').autoFrom, 'report'); assert.equal(by('Vastgoed').kind, 'stock'); assert.equal(by('Liquiditeiten').kind, 'bond')
  assert.equal(by('Opkomende').kind, null)
  const v = mixView(bare(), today), total = list.reduce((t, p) => t + p.value, 0), bonds = list.filter(p => p.kind === 'bond').reduce((t, p) => t + p.value, 0)
  near(v.shares, 1 - bonds / total, 1e-9); assert.ok(v.unknownShare > 0)
  const id = by('Opkomende').id, w = mixView(setKind(bare(), id, 'bond'), today)
  near(w.shares, v.shares - by('Opkomende').value / total, 1e-9)
  near(mixView(setKind(setKind(bare(), id, 'bond'), id, null), today).shares, v.shares, 1e-12)
})
test('wanneer de verdeling geldt', () => {
  const v = mixView(demo(), today), empty = mixView(emptyData(), today)
  assert.equal(mixInPension(v, null), true); assert.equal(mixInPension(v, 4), false, 'een eerder gekozen rendement blijft gelden')
  assert.equal(mixInPension(mixView(setMix(demo(), { pension: true }), today), 4), true); assert.equal(mixInPension(mixView(setMix(demo(), { pension: false }), today), null), false)
  assert.equal(mixInGrowth(v), false); assert.equal(empty.shares, null); assert.equal(mixInPension(empty, null), false)
  assert.equal(mixView(setMix(emptyData(), { shares: 40 }), today).shares, 0.4)
  assert.equal(assumptions({ ...defaultMix(), stockSigma: 0 }).stockSigma, 0)
})
test('verdeling in de opslag', () => {
  const { kinds, mix, ...old } = emptyData()
  assert.deepEqual([validateData(old).kinds, validateData(old).mix], [{}, null])
  const good = { ...old, kinds: { 'a:x:fonds': 'bond' }, mix: { ...defaultMix(), shares: 60, pension: true } }
  assert.deepEqual([validateData(good).kinds, validateData(good).mix], [good.kinds, good.mix])
  for (const bad of [{ kinds: { x: 'goud' } }, { mix: { ...defaultMix(), shares: 101 } }, { mix: { ...defaultMix(), link: 2 } }, { mix: { ...defaultMix(), extra: 1 } }, { mix: { ...defaultMix(), growth: null } }]) assert.throws(() => validateData({ ...old, ...bad }))
})
