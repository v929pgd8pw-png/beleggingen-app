import test from 'node:test'
import assert from 'node:assert/strict'
import { addBank, bankAccounts, parseBalance, removeBank, setBalances, wealth } from '../src/app/bank.js'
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
