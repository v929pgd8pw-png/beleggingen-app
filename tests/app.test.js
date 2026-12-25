import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAmount, validIsin, isinCheckDigit, isDate } from '../src/app/format.js'
import { demoCsv, demoState, DEMO_FUNDS } from '../src/app/demo.js'
import * as model from '../src/app/model.js'
import { quoteUrl } from '../src/app/quotes.js'
import { pathOf, simulate } from '../src/app/projection.js'
import { importAccount } from '../src/import/degiro.js'
import { createStore, memoryBackend, migrate } from '../src/storage/db.js'
import { validateData } from '../src/storage/validate.js'

const TODAY = '2026-06-15'

test('Nederlandse getallen; onduidelijke invoer wordt geweigerd', () => {
  for (const [input, value] of [['1.234,56', 1234.56], ['12,5', 12.5], ['12.5', 12.5], ['€ 1 000', 1000], ['1.234.567', 1234567], ['0,125', 0.125], ['12.3456', 12.3456], ['500', 500]])
    assert.deepEqual(parseAmount(input), { value }, input)
  for (const input of ['1.234', '1,234.56', '1,2,3', '-5', 'abc', '', '12.34,5', '1e3', 'Infinity', '12.'])
    assert.ok(parseAmount(input).error, input)
})

test('ISIN-controlecijfer en datums', () => {
  assert.ok(validIsin('US0378331005'))
  assert.ok(validIsin('NL0000235190'))
  assert.ok(!validIsin('US0378331006'))
  assert.ok(!validIsin('us0378331005'))
  assert.ok(!validIsin('US037833100'))
  assert.equal(isinCheckDigit('US037833100'), '5')
  for (const f of DEMO_FUNDS) assert.ok(validIsin(f.isin) && f.isin.startsWith('XF'))
  assert.ok(isDate('2024-02-29'))
  assert.ok(!isDate('2023-02-29') && !isDate('29-02-2024') && !isDate(''))
})

test('voorbeeld: meerdere fondsen, ruim 3 jaar, dividend, zonder meldingen', () => {
  const r = importAccount(demoCsv(TODAY))
  assert.equal(r.issues.length, 0)
  const data = demoState(TODAY).data
  const o = model.overview(data, TODAY)
  assert.equal(o.positions.length, 7) // 3 bij DEGIRO, 3 fondsen en geld bij Auréus
  assert.equal(o.combined.parts.length, 2)
  assert.ok(o.current && o.value > 0 && o.result !== null)
  assert.equal(o.returns.kind, 'jaar')
  assert.ok(o.years.filter(y => y.value !== null).length >= 3)
  assert.ok(o.dividendYears.length >= 3)
  const buy = model.purchase(data, TODAY, 500, 0)
  assert.equal(buy.status, 'ok')
  const spent = buy.groups.reduce((s, g) => s + g.buyAmount, 0)
  assert.ok(Math.abs(spent + buy.leftover - 500) < 1e-9)
})

const HEAD = demoCsv(TODAY).split('\n')[0]
const F = 'XFDEMOWERE00'
const buyLine = (day, order) => [day, '10:00', day, 'F', F, 'Koop 2 F@ 100,00 EUR', '', 'EUR', '-200,00', 'EUR', '0,00', order].map(x => `"${x}"`).join(',')
const imported = (...days) => model.makeImport(importAccount([HEAD, ...days.map((d, i) => buyLine(d, 'o' + i))].join('\n')), 'x')

test('onder een jaar: periode in plaats van per jaar; latere geldstromen maken de stand onbekend', () => {
  let data = model.applyImport(model.emptyData(), imported('02-03-2026'))
  let o = model.overview(data, TODAY)
  assert.deepEqual([o.value, o.asOf, o.current, o.stale, o.returns.value], [200, '2026-03-02', false, false, null])
  data = model.putTotal(data, TODAY, 210)
  o = model.overview(data, TODAY)
  assert.deepEqual([o.returns.kind, o.value, o.result, o.current], ['periode', 210, 10, true])
  assert.ok(o.returns.value > 0.04 && o.returns.value < 0.06)
  data = model.applyImport(data, imported('10-06-2026', '02-03-2026'))
  data = model.removeTotal(model.putTotal(data, '2026-04-01', 190), TODAY)
  const own = data.sources[0].import
  o = model.overview(model.applyImport(data, { ...own, activities: own.activities.map(a => a.date === '2026-06-10' ? { ...a, type: 'FEE' } : a) }), TODAY)
  assert.deepEqual([o.stale, o.result, o.returns.value], [true, null, null])
})

test('nieuwe import houdt koersen, waarden en groepen; minder dekking wordt gemeld', () => {
  const old = imported('10-06-2026', '02-03-2026')
  const data = model.putPrice(model.putTotal(model.applyImport(demoState(TODAY).data, old), TODAY, 5), F, TODAY, 101)
  const next = imported('02-03-2026')
  const after = model.applyImport(data, next)
  assert.equal(after.sources[0].import, next)
  assert.equal(after.sources.length, 2)
  for (const key of ['prices', 'totals', 'groups', 'invest']) assert.deepEqual(after[key], data[key])
  assert.equal(model.lessCoverage(old, next).length, 2) // eindigt eerder, minder regels
  assert.equal(model.lessCoverage(next, old).length, 0)
  assert.equal(model.lessCoverage(null, next).length, 0)
  assert.throws(() => importAccount('onzin'))
})

test('gelijk verdelen telt altijd op tot precies 100', () => {
  for (let n = 1; n <= 20; n++) assert.equal(model.splitEvenly(n).reduce((s, v) => s + Math.round(v * 100), 0), 10000)
})

test('herinnering voor de back-up', () => {
  const state = demoState(TODAY), now = Date.parse('2026-06-15T12:00:00Z')
  assert.ok(model.needsBackupReminder(state, now))
  state.meta.dismissedAt = '2026-06-01T00:00:00Z'
  assert.ok(!model.needsBackupReminder(state, now))
  Object.assign(state.meta, { dismissedAt: '', backupAt: '2026-05-01T00:00:00Z', changedAt: '2026-04-01T00:00:00Z' })
  assert.ok(!model.needsBackupReminder(state, now))
  state.meta.changedAt = '2026-06-10T00:00:00Z'
  assert.ok(model.needsBackupReminder(state, now))
  state.meta.backupAt = '2026-06-01T00:00:00Z'
  assert.ok(!model.needsBackupReminder(state, now))
})

test('opslag: revisiecontrole, wissen en schema', async () => {
  const backend = memoryBackend(), one = createStore(backend), two = createStore(backend)
  const a = await one.load(), b = await two.load()
  const saved = await one.save({ ...a, data: { ...a.data, exclude: ['x'] } })
  await assert.rejects(two.save(b), { code: 'conflict' })
  assert.deepEqual((await two.load()).data.exclude, ['x'])
  await one.wipe()
  assert.deepEqual((await one.load()).data.sources, [])
  await assert.rejects(one.save(saved), { code: 'conflict' }) // oud tabblad mag gewiste gegevens niet terugzetten
  assert.throws(() => migrate({ schema: 99 }), { code: 'nieuwer' })
})

test('controle van herstelde gegevens', () => {
  const data = demoState(TODAY).data
  assert.deepEqual(validateData(structuredClone(data)), data)
  const broken = [
    d => { d.extra = 1 }, d => { delete d.prices }, d => { d.totals = [{ date: '2026-13-01', value: 1 }] },
    d => { d.prices[0].price = '5' }, d => { d.sources[0].import.activities[0].type = 'HACK' }, d => { d.sources[0].import.activities[0].quantity = null },
    d => { d.groups[0].streef = 90 }, d => { d.funds = [{ isin: 'XF0000000000', name: 'x' }] }, d => { d.exclude = 'x' },
    d => { d.sources[0].import.report.ignored = { a: -1 } }, d => { d.sources[1].account = '123456' }, d => { d.sources[1].months[0].end = 'x' },
    d => { d.sources[1].positions[0].extra = 1 }, d => { d.sources[1].contents[0].lines[0].name = 'x'.repeat(201) }, d => { d.sources[1].flows[0].amount = -1 },
    d => { d.sources[1].kind = 'iets' }, d => { d.sources[1].id = d.sources[0].id }, d => { d.totals = [{ source: 'weg', date: TODAY, value: 1 }] },
    d => { d.symbols = { x: 1 } }, d => { d.types = { XFFICTIEA005: 'geld' } }, d => { d.sources = Array(13).fill(d.sources[0]) }, d => { d.invest.inleg = 5 },
  ]
  for (const [i, spoil] of broken.entries()) {
    const copy = structuredClone(data)
    spoil(copy)
    assert.throws(() => validateData(copy), Error, `geval ${i}`)
  }
  assert.throws(() => validateData(JSON.parse('{"__proto__": {"a": 1}}')))
  assert.throws(() => validateData(null))
})

test('projectie: vaste groei en bandbreedte', () => {
  assert.equal(pathOf(100, 1, 0, 10).at(-1), 220)
  assert.ok(Math.abs(pathOf(100, 1, 12, 0).at(-1) - 112) < 1e-9)
  const r = simulate({ start: 1000, years: 10, pay: 100, annual: 5, vol: 0.15, n: 1000 })
  const [low, mid, high, , p25, p75] = r.paths.map(p => p.at(-1))
  assert.ok(low < p25 && p25 < mid && mid < p75 && p75 < high && r.paths[0].length === 41)
})

test('oude koersen: geen aankoop op basis van een koers ouder dan een maand', () => {
  const { data } = demoState()
  const fund = data.groups.find(g => g.isins.length).isins[0]
  const single = list => ({ ...data, prices: [], sources: [{ ...data.sources[0], import: { ...data.sources[0].import, activities: list, issues: [] } }] })
  const activities = [{ type: 'BUY', date: '2024-01-02', time: '10:00', isin: fund, name: 'X', quantity: 2, price: 10, currency: 'EUR', valueInBaseCurrency: 20, feeInBaseCurrency: 0, orderId: '1' }]
  const old = single(activities)
  assert.deepEqual(model.outdatedPrices(old, TODAY), [fund])
  assert.deepEqual(model.outdatedPrices(model.putPrice(old, fund, '2026-05-15', 12), TODAY), [])
  assert.deepEqual(model.outdatedPrices(model.putPrice(old, fund, '2026-05-14', 12), TODAY), [fund])
  // niet ingedeeld telt niet mee
  assert.deepEqual(model.outdatedPrices({ ...old, groups: [] }, TODAY), [])
  // zonder nieuwe waarde is een oude exacte waarde gemarkeerd als verouderd zodra er latere geldstromen zijn
  const later = single([...activities, { ...activities[0], type: 'FEE', date: '2025-01-02', isin: '', quantity: 0, price: 0, valueInBaseCurrency: 1 }])
  assert.equal(model.overview(later, TODAY).stale, true)
})

test('opzoeklink bevat alleen een geldige ISIN', () => {
  assert.equal(quoteUrl('US0378331005'), 'https://finance.yahoo.com/lookup/?s=US0378331005')
  for (const bad of ['', 'US0378331006', 'javascript:alert(1)', 'US0378331005&x=1']) assert.equal(quoteUrl(bad), null)
})
