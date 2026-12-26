import test from 'node:test'
import assert from 'node:assert/strict'
import * as P from '../src/app/projection.js'
import * as S from '../src/app/savings.js'
import { addBank, parseRate, setRates } from '../src/app/bank.js'
import { emptyData, overview, history } from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'
import { validateData } from '../src/storage/validate.js'

const TODAY = '2026-06-15'
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is niet ${b}`)
const tax = { ...P.BOX3, partner: false, vrijstelling_gebruikt: 0, dividendrendement: 2 }
const base = { tax, startYear: 2027, inflation: 2, index: true, indexRate: 2 }

test('rente op rente en inleg, met de hand nagerekend', () => {
  const save = { start: 10000, rate: 2, pay: 0, fixed: 0 }
  near(S.savingsPath(save, 2).at(-1), 10404)
  near(S.interestOf(save, 2), 404)
  // 100 per maand, factor q = 1,02^(1/12): som van de meetkundige reeks
  const q = 1.02 ** (1 / 12)
  near(S.savingsPath({ ...save, start: 0, pay: 100 }, 1).at(-1), 100 * (q ** 12 - 1) / (q - 1))
  assert.equal(S.interestOf({ ...save, rate: 0, pay: 50 }, 10), 0)
})

test('box 3 over alles samen: een vrijstelling, eigen forfait voor spaargeld', () => {
  // 100.000 belegd en 100.000 spaar: grondslag 200.000 - 59.357 = 140.643, gemiddeld forfait (6 + 1,28) / 2 = 3,64%
  near(S.wealthTax(2027, 1e5, 1.1e5, 0, 1e5, 2000, tax), 140643 * 0.0364 * 0.36, 1e-6)
  // tegenbewijs: werkelijk 500 + 1.000 rente
  near(S.wealthTax(2027, 1e5, 100500, 0, 1e5, 1000, tax), 1500 * 0.36)
  assert.equal(S.wealthTax(2027, 20000, 25000, 0, 30000, 600, tax), 0)
  assert.equal(S.wealthTax(2027, 0, 0, 0, 0, 0, tax), 0)
  // nieuw stelsel: dividend 2.000 + rente 3.000 - 1.800 = 3.200 tegen 35,5%
  near(S.wealthTax(2030, 1e5, 2e5, 0, 1e5, 3000, tax), 3200 * 0.355)
  for (const y of [2027, 2030]) near(S.wealthTax(y, 2e5, 2.2e5, 1000, 0, 0, tax), P.yearTax(y, 2e5, 2.2e5, 1000, tax))
})

test('zonder spaargeld gelijk aan de bestaande projectie', () => {
  for (const opts of [{}, base]) {
    const a = S.wealthPath(150000, 12, 6, 500, S.NO_SAVINGS, opts), b = P.netPath(150000, 12, 6, 500, opts)
    a.values.forEach((v, i) => near(v, b.values[i], 1e-4))
    near(a.latent, b.latent, 1e-4); near(a.paid, b.paid, 1e-4); near(a.added, b.added, 1e-6)
  }
  const input = { start: 150000, years: 6, pay: 500, vol: 0.18, annual: 6, n: 501, ...base }
  const a = P.netSimulate({ ...input, save: S.NO_SAVINGS, taxOf: S.wealthTax }), b = P.netSimulate(input)
  a.paths.forEach((p, j) => p.forEach((v, i) => near(v, b.paths[j][i], 1e-4)))
})

test('Monte Carlo zonder schommeling is gelijk aan het vaste pad, ook als spaargeld de belasting betaalt', () => {
  const save = { start: 300000, rate: 2.5, pay: 400, fixed: 1500 }
  for (const [start, pay] of [[150000, 500], [0, 0]]) {
    const path = S.wealthPath(start, 10, 6, pay, save, base)
    const mc = P.netSimulate({ start, years: 10, pay, vol: 0, annual: 6, n: 4, ...base, save, taxOf: S.wealthTax })
    mc.paths[1].forEach((v, i) => near(v, path.values[i * 3], 1e-3))
    assert.ok(path.paid > 0)
  }
  const free = S.wealthPath(0, 10, 0, 0, save, {})
  near(free.values.at(-1), S.savingsPath(save, 10).at(-1) + 1500, 1e-4)
  const u = S.wealthBuildUp({ start: 150000, years: 10, pay: 500, rate: 6, ter: 0.2, tax, startYear: 2027, inflation: 2, index: false, save })
  near(u.gross - u.costs - u.tax - u.inflation, u.net)
  near(u.gross, P.pathOf(150000, 10, 6.2, 500).at(-1) + S.savingsPath(save, 10).at(-1) + 1500, 1e-3)
})

test('rente telt mee in de kans onder start + inleg', () => {
  const input = { start: 1000, years: 5, pay: 0, vol: 0.2, annual: 0, n: 2000 }
  assert.ok(P.simulate({ ...input, cushion: 300 }).loss < P.simulate(input).loss)
})

test('stand van nu: gewogen rente, betaalrekening apart, ontbrekende rente gemeld', () => {
  let d = emptyData()
  for (const [name, type, value, rate] of [['A', 'spaar', 3000, 2], ['B', 'spaar', 1000, null], ['C', 'betaal', -50, 9]]) d = addBank(d, { name, type, value, rate }, TODAY, () => name).data
  const { now, save, on } = S.savingsInput(d)
  assert.deepEqual([now.start, now.fixed, now.rate, now.noRate, on], [4000, -50, 1.5, ['B'], true])
  assert.deepEqual(save, { start: 4000, rate: 1.5, pay: 0, fixed: -50 })
  assert.equal(d.bank[2].rate, null)
  d = { ...setRates(d, new Map([['B', 2]])), forecast: { ...d.forecast, savePay: 75, saveRate: 3, savings: false } }
  assert.deepEqual([S.savingsNow(d).rate, S.savingsInput(d).save.rate, S.savingsInput(d).save.pay, S.savingsInput(d).on], [2, 3, 75, false])
  assert.equal(S.savingsInput(emptyData()).on, false)
  assert.equal(overview(d, TODAY).value, null)
  assert.equal(history(d, TODAY).mwr, null)
  assert.deepEqual([parseRate(''), parseRate('1,75')], [{ value: null }, { value: 1.75 }])
  assert.ok(parseRate('21').error && parseRate('x').error)
})

test('gegevens van 0.7.0 blijven geldig', () => {
  const data = demoState(TODAY).data, was = structuredClone(data)
  for (const a of was.bank) delete a.rate
  for (const k of ['savings', 'savePay', 'saveRate']) delete was.forecast[k]
  const clean = validateData(was)
  assert.deepEqual([clean.forecast.savings, clean.forecast.savePay, clean.forecast.saveRate, clean.bank[0].rate], [true, null, null, null])
  assert.equal(S.savingsInput(was).on, true)
  assert.ok(Number.isFinite(S.savingsInput(was).save.rate))
  assert.throws(() => validateData({ ...data, forecast: { ...data.forecast, savePay: -1 } }))
  assert.throws(() => validateData({ ...data, bank: [{ ...data.bank[0], rate: 99 }] }))
})
