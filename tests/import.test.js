import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCsv, parseNumber } from '../src/import/csv.js'
import { importAccount, distribute, subset, MAX_BYTES } from '../src/import/degiro.js'
import { A, B, C, D, HEAD, row, csv } from './helpers.js'

const sample = readFileSync(new URL('fixtures/account.csv', import.meta.url), 'utf8')
const result = importAccount('﻿' + sample)
const of = (type, isin) => result.activities.filter(a => a.type === type && (!isin || a.isin === isin))
const sum = (list, key) => Math.round(list.reduce((s, x) => s + x[key], 0) * 100) / 100
const cashRow = (desc, amount, extra = {}) => row({ desc, amount, isin: '', name: '', ...extra })

test('csv en Nederlandse getallen', () => {
  assert.deepEqual(parseCsv('﻿a,"b,""c""\nd",\r\n1,2,3\n'), [['a', 'b,"c"\nd', ''], ['1', '2', '3']])
  assert.throws(() => parseCsv('a,"b'), /afgesloten/)
  assert.equal(parseNumber('1.234,56'), 1234.56)
  assert.equal(parseNumber('-1.000'), -1000)
  assert.equal(parseNumber('0,5'), 0.5)
  for (const bad of ['', '1,234.56', '12.34', 'abc', '1e3']) assert.ok(Number.isNaN(parseNumber(bad)), bad)
})

test('elke rij is verwerkt, genegeerd of gemeld', () => {
  const r = result.report
  assert.equal(r.total, 31)
  assert.equal(r.total, r.processed + r.ignoredTotal + r.issueRows)
  assert.equal(r.issueRows, 3)
  assert.deepEqual(r.ignored, { geldmarktfonds: 1, 'cash sweep': 1, 'overboeking geldrekening': 2, 'iDEAL-reservering': 1, storting: 3 })
  assert.equal(r.processed, 20)
  assert.ok(!result.activities.some(a => a.isin === 'XFFICTIEE007'), 'geldmarktfonds is geen positie')
})

test('order met deeluitvoeringen: kosten precies een keer', () => {
  const buys = of('BUY', A)
  assert.deepEqual(buys.map(a => [a.quantity, a.price, a.valueInBaseCurrency, a.feeInBaseCurrency]), [[6, 10, 60, 1.76], [4, 10.5, 42, 1.24]])
  assert.ok(buys.every(a => a.orderId === 'order-1'))
  assert.deepEqual(of('SELL').map(a => [a.quantity, a.valueInBaseCurrency, a.feeInBaseCurrency]), [[5, 60, 1]])
})

test('transactie in vreemde valuta krijgt het eurobedrag uit de valutaregels', () => {
  const [buy] = of('BUY', B)
  assert.deepEqual([buy.currency, buy.price, buy.valueInBaseCurrency, buy.feeInBaseCurrency], ['USD', 50, 92, 1])
})

test('dividend: bruto, belasting als kosten, correctie en omrekening', () => {
  assert.deepEqual(of('DIVIDEND', A).map(a => [a.valueInBaseCurrency, a.feeInBaseCurrency]), [[4, 0.6]])
  const usd = of('DIVIDEND', B)
  assert.equal(usd.length, 2)
  assert.equal(sum(usd, 'valueInBaseCurrency'), 6.15) // (10 - 2) / 1,3
  assert.equal(sum(usd, 'feeInBaseCurrency'), 1.15)
  assert.equal(Math.round((sum(usd, 'valueInBaseCurrency') - sum(usd, 'feeInBaseCurrency')) * 100), 500)
})

test('niet om te rekenen dividend wordt gemeld en niet geteld', () => {
  assert.equal(of('DIVIDEND', C).length, 0)
  const issue = result.issues.find(i => i.isin === C)
  assert.deepEqual([issue.code, issue.severity], ['niet_omgerekend', 'waarschuwing'])
})

test('kosten, rente, onbekende regels en bedrijfsgebeurtenissen', () => {
  assert.deepEqual(of('FEE').map(a => a.valueInBaseCurrency), [2.5])
  assert.deepEqual(of('INTEREST').map(a => a.valueInBaseCurrency).sort(), [-0.4, 1.2])
  assert.deepEqual(result.issues.filter(i => i.code !== 'niet_omgerekend').map(i => [i.code, i.severity, i.isin]).sort(),
    [['corporate_action', 'blokkerend', D], ['onbekend', 'waarschuwing', '']])
})

test('productnaam met cijfers en @, groot en gebroken aantal', () => {
  const r = importAccount(csv(
    row({ desc: 'Koop 0,5 Deel@ 3 EUR', amount: '-1,50', order: 'b' }),
    row({ desc: 'Koop 1.000 Fonds 2@3 ETF@ 1,5 EUR', amount: '-1.500,00', order: 'a' })))
  assert.deepEqual(r.activities.map(a => [a.quantity, a.name]).sort((x, y) => x[0] - y[0]), [[0.5, 'Deel'], [1000, 'Fonds 2@3 ETF']])
  assert.equal(r.issues.length, 0)
})

test('omrekening kan een nieuwer dividend openlaten, afronding telt exact op', () => {
  const div = (date, amount, isin) => row({ date, isin, desc: 'Dividend', ccy: 'USD', amount })
  const r = importAccount(csv(
    div('05-02-2024', '7,00', C),
    cashRow('Valuta Creditering', '1,00', { date: '05-02-2024', time: '06:00' }),
    cashRow('Valuta Debitering', '-3,00', { date: '05-02-2024', time: '06:00', fx: '3,0000', ccy: 'USD' }),
    div('01-02-2024', '1,00', A), div('01-02-2024', '1,00', B), div('01-02-2024', '1,00', D)))
  assert.equal(sum(r.activities, 'valueInBaseCurrency'), 1)
  assert.deepEqual(r.activities.map(a => a.valueInBaseCurrency).sort(), [0.33, 0.33, 0.34])
  assert.deepEqual(r.issues.map(i => i.isin), [C])
})

test('omrekening voor het dividend telt niet; teruggedraaide omrekening wel', () => {
  const fx = (date, usd, eur) => [
    cashRow('Valuta Creditering', eur, { date }),
    cashRow(usd.startsWith('-') ? 'Valuta Debitering' : 'Valuta Creditering', usd, { date, ccy: 'USD', fx: '2,0000' })]
  const early = importAccount(csv(row({ date: '05-02-2024', desc: 'Dividend', ccy: 'USD', amount: '4,00' }), ...fx('01-02-2024', '-4,00', '2,00')))
  assert.equal(early.activities.length, 0)
  assert.equal(early.report.issueRows, 3)
  const back = importAccount(csv(...fx('06-02-2024', '4,00', '-2,00'), row({ date: '05-02-2024', desc: 'Dividend', ccy: 'USD', amount: '-4,00' })))
  assert.deepEqual(back.activities.map(a => a.valueInBaseCurrency), [-2])
  assert.equal(back.issues.length, 0)
})

test('belasting zonder dividend, koop zonder order-id, te veel verkocht', () => {
  assert.equal(importAccount(csv(row({ desc: 'Dividendbelasting', amount: '-1,00' }))).issues[0].code, 'belasting')
  assert.equal(importAccount(csv(row({ desc: 'Koop 1 X@ 1 EUR', amount: '-1,00' }))).issues[0].severity, 'blokkerend')
  const r = importAccount(csv(row({ desc: 'Verkoop 2 X@ 1 EUR', amount: '2,00', order: 'v' })))
  assert.deepEqual([r.issues[0].code, r.issues[0].severity, r.report.processed], ['te_weinig_stukken', 'blokkerend', 1])
  assert.match(r.issues[0].message, /eerste storting/)
})

test('duidelijke fouten bij het verkeerde bestand', () => {
  const code = c => e => e.code === c
  assert.throws(() => importAccount('Date,Time,Value date,Product,ISIN,Description,FX,Change,,Balance,,Order Id'), e => e.code === 'engels' && /Nederlands/.test(e.message))
  assert.throws(() => importAccount('Datum,Tijd,Product,ISIN,Beurs,Uitvoeringsplaats,Aantal,Koers,,Lokale waarde'), e => e.code === 'transactions' && /Account\.csv/.test(e.message))
  assert.throws(() => importAccount('a,b\n1,2'), code('onbekend'))
  assert.throws(() => importAccount(HEAD + 'x'.repeat(MAX_BYTES)), code('te_groot'))
})

test('tekst uit het bestand blijft onbewerkt', () => {
  const r = importAccount(csv(row({ desc: 'Koop 1 <img src=x>@ 1 EUR', amount: '-1,00', order: 'h' })))
  assert.equal(r.activities[0].name, '<img src=x>')
})

test('verdelen in centen en deelverzameling', () => {
  assert.deepEqual(distribute(100, [1, 1, 1]), [33, 34, 33])
  assert.deepEqual(distribute(0, [5, 5]), [0, 0])
  const u = [1, 2, 4].map(sum => ({ sum }))
  assert.deepEqual(subset(u, 3).map(x => x.sum), [1, 2])
  assert.equal(subset(u, 100), null)
})
