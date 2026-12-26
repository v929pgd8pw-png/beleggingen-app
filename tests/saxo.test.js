import test from 'node:test'
import assert from 'node:assert/strict'
import { importSaxo } from '../src/import/saxo.js'
import { readXlsx } from '../src/import/xlsx.js'
import { readFile, addFile, providerOf, cashDoubt, setCashOn, suggestTarget, defaultName } from '../src/app/accounts.js'
import { computePositions } from '../src/engine/positions.js'
import { emptyData, overview, priceProblems, heldPositions } from '../src/app/model.js'
import { addBank, wealth, wealthHistory } from '../src/app/bank.js'
import { savingsInput } from '../src/app/savings.js'
import { yields } from '../src/app/yields.js'
import { validateData } from '../src/storage/validate.js'
import { saxoReport, workbook, zip, FUNDS } from './fixtures/saxo.mjs'
import { demoState } from '../src/app/demo.js'

const pick = (r, type, isin) => r.activities.filter(a => a.type === type && (!isin || a.isin === isin))

test('Saxo: aankopen, verkopen, kosten, dividend en rente in euro', async () => {
  const r = await importSaxo(saxoReport())
  assert.deepEqual(r.issues.filter(i => i.severity === 'blokkerend'), [])
  assert.deepEqual(r.report, { total: 13, processed: 12, ignored: { 'storting of opname': 1 }, ignoredTotal: 1, issueRows: 0 })
  const [bought, moved] = pick(r, 'BUY', FUNDS.dollar), [sold] = pick(r, 'SELL', FUNDS.dollar)
  assert.deepEqual([bought.valueInBaseCurrency, bought.feeInBaseCurrency, bought.quantity], [900, 1, 10])
  assert.deepEqual([sold.valueInBaseCurrency, sold.feeInBaseCurrency], [1794, 2])
  // overgeboekt: oorspronkelijke datum, kostprijs uit het gerealiseerde rendement (1.792 - 339 - 901)
  assert.deepEqual([moved.date, moved.valueInBaseCurrency], ['2030-03-10', 552])
  assert.deepEqual([pick(r, 'BUY', FUNDS.moved)[0].date, pick(r, 'BUY', FUNDS.moved)[0].valueInBaseCurrency], ['2030-03-10', 600])
  assert.equal(r.issues.filter(i => i.code === 'overgeboekt').length, 2)
  assert.deepEqual(pick(r, 'DIVIDEND').map(a => [a.date, a.valueInBaseCurrency]), [['2030-07-01', 30]])
  assert.deepEqual([pick(r, 'FEE')[0].valueInBaseCurrency, pick(r, 'INTEREST')[0].valueInBaseCurrency], [12.5, 1.25])
  assert.deepEqual([r.cash[0], r.cash.at(-1), r.cash.length], [{ date: '2030-01-02', value: 20000 }, { date: '2030-11-01', value: 16309.75 }, 10])
  assert.equal(bought.name, 'Proef Dollar Inc.'); assert.equal(pick(r, 'SELL', FUNDS.world)[0].name, 'Proef Wereld & Co <ETF>')
})

test('Saxo: gerealiseerd rendement gelijk aan dat van Saxo, splitsing verandert alleen het aantal', async () => {
  const { activities } = await importSaxo(saxoReport()), p = computePositions(activities)
  assert.deepEqual(Object.fromEntries(p.positions.map(x => [x.isin, x.quantity])), { [FUNDS.world]: 60, [FUNDS.split]: 250, [FUNDS.moved]: 20 })
  const only = id => computePositions(activities.filter(a => a.isin === id)).realised
  assert.ok(Math.abs(only(FUNDS.dollar) - 339) < 1e-9 && Math.abs(only(FUNDS.world) - 400) < 1e-9)
})

test('Saxo: niets persoonlijks bewaard', async () => {
  const f = await readFile(saxoReport(), ''), text = JSON.stringify(f)
  assert.equal(f.kind, 'saxo')
  assert.ok(!/9999999/.test(text))
})

test('Saxo: overgeboekt en nog in bezit gebruikt een nabije wisselkoers; zonder koers blokkeert het', async () => {
  const held = await importSaxo(saxoReport({ edit: l => l.filter(x => x.quantity !== -15) }))
  assert.ok(held.issues.some(i => i.code === 'koers_benaderd'))
  assert.equal(pick(held, 'BUY', FUNDS.dollar)[1].valueInBaseCurrency, 540)
  const none = await importSaxo(saxoReport({ edit: l => l.filter(x => x.isin !== FUNDS.dollar || x.amount === 0) }))
  assert.ok(none.issues.some(i => i.code === 'geen_koers' && i.severity === 'blokkerend'))
})

test('Saxo: onbekende gebeurtenissen vallen op', async () => {
  const codes = async extra => (await importSaxo(saxoReport({ edit: l => [...l, extra] }))).issues.filter(i => i.code !== 'overgeboekt').map(i => [i.severity, i.code])
  assert.deepEqual(await codes({ kind: 'Corporate action', action: 'Fusie', date: '2030-12-01', amount: 0, isin: FUNDS.world, event: '9' }), [['blokkerend', 'corporate_action']])
  assert.deepEqual(await codes({ kind: 'Geldoverboeking', action: 'Iets nieuws', date: '2030-12-01', amount: 5 }), [['waarschuwing', 'onbekend']])
  assert.deepEqual(await codes({ kind: 'Transactie', action: 'Verkoop -999 @ 1 EUR', date: '2030-12-01', amount: 999, isin: FUNDS.world, quantity: -999, price: 1, local: 999, tid: 'z' }), [['blokkerend', 'te_weinig_stukken']])
})

test('Excel: verkeerd, beschadigd en veel te groot bestand', async () => {
  await assert.rejects(importSaxo(workbook({ Blad1: [['a']] })), e => e.code === 'niet_saxo')
  const good = saxoReport()
  await assert.rejects(importSaxo(good.subarray(0, good.length - 40)), e => e.code === 'beschadigd')
  for (let i = 0; i < 40; i++) {
    const bad = good.slice(); for (let k = 0; k < 8; k++) bad[(i * 7919 + k * 104729) % bad.length] ^= 0xff
    await importSaxo(bad).catch(e => assert.equal(e.name, 'ImportError', String(e)))
  }
  await assert.rejects(readXlsx(zip({ 'xl/_rels/workbook.xml.rels': '', 'xl/workbook.xml': ' '.repeat(90 * 1024 * 1024) })), e => e.code === 'te_groot')
  assert.deepEqual((await importSaxo(saxoReport({ method: 0 }))).activities, (await importSaxo(good)).activities)
})

test('Saxo als rekening: naast DEGIRO, bijwerken, back-up, rendement per bron en per positie', async () => {
  const f = await readFile(saxoReport(), '2030-12-01T10:00:00Z')
  let { data } = addFile(emptyData(), f, '', '')
  assert.deepEqual([data.sources[0].kind, data.sources[0].broker, data.sources[0].name, providerOf(data.sources[0])], ['degiro', 'saxo', 'Saxo', 'saxo'])
  assert.equal(suggestTarget(data.sources, f), data.sources[0].id)
  assert.equal(suggestTarget(data.sources, { ...f, kind: 'degiro' }), '')
  assert.equal(defaultName(data.sources, f), 'Saxo 2')
  data = addFile(data, f, data.sources[0].id, '').data
  assert.equal(data.sources.length, 1)
  assert.deepEqual(validateData(structuredClone(data)).sources, data.sources)
  assert.throws(() => validateData({ ...data, sources: [{ ...data.sources[0], broker: 'x' }] }))
  data.prices = [[FUNDS.world, 65], [FUNDS.split, 9], [FUNDS.moved, 33]].map(([isin, price]) => ({ isin, date: '2030-12-31', price }))
  const o = overview(data, '2030-12-31'), y = yields(data, '2030-12-31')
  assert.equal(o.value, 60 * 65 + 250 * 9 + 20 * 33)
  assert.ok(o.returns.value > 0 && y.sources[0].life.value === o.returns.value)
  assert.deepEqual([y.held.length, y.sold.length, y.held[0].account], [3, 1, 'Saxo'])
  assert.equal(heldPositions(data, '2030-12-31').length, 3)
  const demo = demoState('2030-12-31').data, both = addFile(demo, f, '', '').data
  assert.ok(overview(both, '2030-12-31').positions.some(p => p.account === 'Saxo') && overview(both, '2030-12-31').positions.some(p => p.account === 'DEGIRO'))
})

test('Saxo: een splitsing maakt opgehaalde koersen niet verdacht', async () => {
  const { data } = addFile(emptyData(), await readFile(saxoReport(), ''), '', '')
  data.symbols = { [FUNDS.split]: { symbol: 'S', currency: 'EUR', name: 'S', type: '', confirmed: true } }
  data.prices = [['2030-07-26', 209], ['2030-08-02', 8.5]].map(([date, price]) => ({ isin: FUNDS.split, date, price, source: 'koersdienst', currency: 'EUR', rate: 1 }))
  data.quotes = { ...data.quotes, splits: [{ isin: FUNDS.split, date: '2030-08-01', factor: 25 }] }
  assert.deepEqual([priceProblems(data).wrong.size, priceProblems(data).splits.length], [0, 0])
})

test('Saxo: geld op de rekening telt mee in het vermogen, niet in het rendement; uitzetten kan en blijft', async () => {
  const f = await readFile(saxoReport(), ''), T = '2030-11-20'
  let { data } = addFile(emptyData(), f, '', '')
  data.prices = [[FUNDS.world, 60], [FUNDS.split, 8], [FUNDS.moved, 30]].map(([isin, price]) => ({ isin, date: T, price }))
  const invest = overview(data, T).value, w = wealth(data, T), id = data.sources[0].id
  assert.deepEqual([w.value, w.parts.map(p => p.id)], [invest + 16309.75, ['beleggingen', 'geld']])
  const h = wealthHistory(data, T)
  assert.deepEqual([h.at(-1).total, h.at(-1).exact], [w.value, true])
  assert.ok(h.every(r => r.bank !== null) && h.some(r => r.date.startsWith('2030-03') && r.bank === 12099))
  assert.deepEqual([savingsInput(data).save.fixed, savingsInput(data).save.start], [16309.75, 0])
  assert.deepEqual(wealth(data, '2031-03-01').oldCash, ['Geld bij Saxo'])
  const off = setCashOn(data, id, false)
  assert.deepEqual(wealth(off, T).parts.map(p => p.id), ['beleggingen'])
  assert.equal(addFile(off, f, id, '').data.sources[0].cash.on, false)
  assert.equal(overview(off, T).returns.value, overview(data, T).returns.value)
  assert.deepEqual(validateData(structuredClone(data)).sources, data.sources)
  const { cash, ...before } = data.sources[0]
  assert.deepEqual(validateData({ ...data, sources: [before] }).sources, [before])
})

test('Saxo: geld telt niet vanzelf mee als het al is ingevuld of niet kan kloppen', async () => {
  const f = await readFile(saxoReport(), '')
  const own = addBank(emptyData(), { name: 'Saxo kasgeld', type: 'betaal', value: 5 }, '2030-11-20').data
  assert.equal(addFile(own, f, '', '').data.sources[0].cash.on, false)
  const late = await readFile(saxoReport({ edit: l => l.slice(1) }), '')
  assert.equal(addFile(emptyData(), late, '', '').data.sources[0].cash.on, false)
  assert.equal(cashDoubt(emptyData(), [{ date: '2030-01-01', value: 10 }, { date: '2030-01-05', value: -50 }, { date: '2030-01-07', value: 10 }]), null)
  assert.equal(cashDoubt(emptyData(), [{ date: '2030-01-05', value: -50 }, { date: '2030-02-07', value: 10 }]), 'onvolledig')
})
