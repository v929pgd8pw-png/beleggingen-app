import test from 'node:test'
import assert from 'node:assert/strict'
import { addBank, chartPoints, bankAccounts, parseBalance, removeBalance, removeBank, setBalances, wealth, wealthHistory } from '../src/app/bank.js'
import { emptyData, overview, needsBackupReminder, putTotal } from '../src/app/model.js'
import { demoState } from '../src/app/demo.js'
import { validateData } from '../src/storage/validate.js'

const TODAY = '2026-06-15'
const make = (data, name, type, value, day = TODAY) => addBank(data, { name, type, value }, day, () => name).data
const strip = ({ bank, ...rest }) => rest

test('saldo lezen: ook rood staan, onzin niet', () => {
  for (const [text, value] of [['1.234,56', 1234.56], ['-250', -250], ['2.000', 2000], ['-1.500', -1500], ['€ 12.345', 12345], ['−12,5', -12.5], ['0', 0], ['-0', 0]]) assert.deepEqual(parseBalance(text), { value }, text)
  assert.ok(Object.is(parseBalance('-0').value, 0))
  for (const text of ['', '-', '0.125', '--5', 'abc', '5-', '9999999999']) assert.ok(parseBalance(text).error, text)
})

test('rekeningen toevoegen, bijwerken en verwijderen', () => {
  let d = make(make(strip(emptyData()), 'Spaar', 'spaar', 1000, '2026-05-01'), 'Betaal', 'betaal', -20.5)
  assert.ok(addBank(d, { name: ' spaar ', type: 'spaar', value: 1 }, TODAY).error)
  assert.ok(addBank(d, { name: ' ', type: 'spaar', value: 1 }, TODAY).error)
  assert.ok(addBank(d, { name: 'x', type: 'toString', value: 1 }, TODAY).error)
  d = setBalances(setBalances(d, new Map([['Spaar', 1100]]), TODAY), new Map([['Spaar', 1200]]), TODAY)
  assert.deepEqual(bankAccounts(d)[0].balances, [{ date: '2026-05-01', value: 1000 }, { date: TODAY, value: 1200 }])
  assert.equal(bankAccounts(d)[1].balances.length, 1)
  assert.deepEqual(bankAccounts(removeBank(d, 'Spaar')).map(a => a.name), ['Betaal'])
})

test('totaal vermogen: beleggingen plus saldo\'s, zonder het rendement te raken', () => {
  const data = demoState(TODAY).data, w = wealth(data, TODAY), o = overview(data, TODAY)
  assert.equal(w.value, Math.round((o.value + 8000 + 1450.25) * 100) / 100)
  assert.deepEqual(w.parts.map(p => p.name), ['Beleggingen', 'Spaargeld', 'Betaalrekeningen'])
  assert.ok(Math.abs(w.parts.reduce((t, p) => t + p.share, 0) - 1) < 1e-9)
  assert.deepEqual([w.missing, w.old], [[], []])
  assert.equal(JSON.stringify(overview({ ...data, bank: [] }, TODAY)), JSON.stringify(o))
})

test('onbekende waarde telt niet als nul; oude saldo\'s worden gemeld', () => {
  const full = demoState(TODAY).data
  let d = { ...full, sources: [full.sources[0]], prices: [], bank: [] }
  d = make(d, 'Spaar', 'spaar', 500, '2026-01-01')
  let w = wealth(d, TODAY)
  assert.deepEqual([w.value, w.missing, w.old], [500, ['DEGIRO (voorbeeld)'], ['Spaar']])
  w = wealth(putTotal(d, TODAY, 2000), TODAY)
  assert.deepEqual([w.value, w.missing], [2500, []])
  assert.equal(wealth(emptyData(), TODAY).value, null)
  const red = wealth(make(emptyData(), 'Rood', 'betaal', -10), TODAY)
  assert.deepEqual([red.value, red.parts[0].share], [-10, null])
})

test('back-up: oude gegevens zonder saldo\'s blijven geldig, onzin niet', () => {
  const data = demoState(TODAY).data
  assert.deepEqual(validateData(data), data)
  assert.deepEqual(validateData(strip(data)), { ...data, bank: [] })
  const [a] = data.bank
  for (const bank of [null, {}, [{ ...a, balances: [] }], [{ ...a, balances: 'x' }], [{ ...a, type: 'x' }], [{ ...a, extra: 1 }], [a, a], [{ ...a, balances: [{ date: 'x', value: 1 }] }], [{ ...a, balances: [{ date: TODAY, value: '1' }] }]])
    assert.throws(() => validateData({ ...data, bank }), JSON.stringify(bank))
  const only = { data: make(emptyData(), 'Spaar', 'spaar', 1), meta: { backupAt: '', dismissedAt: '' } }
  assert.equal(needsBackupReminder(only), true)
})

test('vermogen in de tijd: nooit nul voor onbekend, vandaag gelijk aan het totaal', () => {
  const data = demoState(TODAY).data, rows = wealthHistory(data, TODAY)
  assert.equal(rows.at(-1).date, TODAY)
  assert.equal(rows.at(-1).total, wealth(data, TODAY).value)
  assert.ok(Math.abs(rows.at(-1).invest + rows.at(-1).bank - rows.at(-1).total) < 0.011)
  assert.deepEqual(rows.map(r => r.date), [...new Set(rows.map(r => r.date))].sort())
  for (const r of rows) if (r.total != null) assert.ok(Math.abs(r.invest + r.bank - r.total) < 0.011)
  assert.deepEqual(wealthHistory({ ...data, bank: [] }, TODAY), [])
})

test('vermogen in de tijd: saldo geldt tot het volgende, met schatting als het oud is', () => {
  let d = make(emptyData(), 'A', 'spaar', 100, '2026-01-01')
  d = setBalances(d, new Map([['A', 300]]), '2026-06-01')
  d = make(d, 'B', 'betaal', 50, '2026-02-01')
  const rows = wealthHistory(d, TODAY)
  assert.deepEqual(rows.map(r => [r.date, r.total, r.exact]), [['2026-01-01', null, false], ['2026-02-01', 150, true], ['2026-06-01', 350, false], [TODAY, 350, false]])
  // een rekening die nog niet bestond: 0 invullen maakt de eerdere stand bekend
  const zero = wealthHistory(setBalances(d, new Map([['B', 0]]), '2026-01-01'), TODAY)
  assert.deepEqual([zero[0].date, zero[0].total], ['2026-01-01', 100])
  assert.deepEqual(removeBalance(d, 'A', '2026-06-01').bank[0].balances, [{ date: '2026-01-01', value: 100 }])
  assert.equal(removeBalance(d, 'B', '2026-02-01').bank[1].balances.length, 1)
})

test('vermogen in de tijd: vóór de eerste aankoop niets belegd; oude beleggingswaarde telt niet mee', () => {
  const full = demoState(TODAY).data, o = overview({ ...full, sources: [full.sources[0]] }, TODAY)
  const one = { ...full, sources: [full.sources[0]], bank: [] }
  const rows = wealthHistory(make(one, 'A', 'spaar', 1000, '2020-01-01'), TODAY)
  assert.ok(rows[0].date === '2020-01-01' && rows[0].invest === 0 && rows[0].total === 1000)
  assert.equal(rows.find(r => r.date === o.first).invest, o.chart[0][1])
  const later = wealthHistory(make(one, 'A', 'spaar', 1000, '2027-06-01'), '2027-06-01')
  assert.deepEqual([later.at(-1).invest, later.at(-1).total], [null, null])
})

test('grafiekpunten: bekende momenten blijven verbonden over een gat, gestippeld', () => {
  const rows = [['2024-01-01', 10], ['2024-01-31', 12], ['2024-06-30', null], ['2024-12-31', 20]].map(([date, total]) => ({ date, total, exact: true }))
  const points = chartPoints(rows, 'total', r => !r.exact)
  assert.deepEqual(points.map(p => p.slice(1)), [[10, false, false], [12, false, false], [20, false, true]])
  assert.deepEqual(chartPoints([], 'total'), [])
})
