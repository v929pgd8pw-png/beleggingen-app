import test from 'node:test'
import assert from 'node:assert/strict'
import { weekly, detectSplits, getJson, PriceError } from '../src/prices/alphavantage.js'
import { findSymbols, parseCandidates, sameName } from '../src/prices/symbols.js'
import { eurRates } from '../src/prices/fx.js'
import { updatePrices, mergePrices, PACE_MS } from '../src/prices/update.js'
import { priceBook } from '../src/engine/positions.js'
import { priceSeries } from '../src/engine/benchmark.js'
import { KEY, NOW, NOTES, row, series, listing, reply, fakeFetch } from './fixtures/prices.mjs'

const A = 'IE00BK5BQT80', B = 'NL0000235190', C = 'US0378331005'
const answer = (body, status, headers) => ({ fetch: async () => reply(body, status, headers), now: NOW })
const rejects = (promise, type) => assert.rejects(promise, e => {
  assert.ok(e instanceof PriceError, String(e))
  assert.equal(e.type, type)
  assert.ok(!(e.message + e.stack + JSON.stringify(e)).includes(KEY) && !/https?:|apikey/.test(e.message) && !e.cause)
  return true
})
const one = (isin, symbol, currency = 'EUR') => ({ [isin]: { symbol, currency, name: 'x' } })
const run = (fake, extra) => {
  const sleeps = []
  return updatePrices({ positions: [{ isin: A }], key: KEY, fetch: fake.fetch, now: NOW, from: '2026-01-01', sleep: async ms => { sleeps.push(ms) }, ...extra })
    .then(out => ({ ...out, sleeps }))
}

test('weekly: oplopend, getallen, veilige aanvraag', async () => {
  const fake = fakeFetch()
  const out = await weekly('VWCE.DEX', KEY, { fetch: fake.fetch, now: NOW })
  assert.deepEqual(out.rows.map(r => r.date), ['2026-03-06', '2026-03-13', '2026-03-17'])
  assert.equal(out.rows[2].close, 103)
  assert.deepEqual(out.splits, [])
  assert.ok(!JSON.stringify(out).includes(KEY))
  const { url, options } = fake.calls[0], u = new URL(url)
  assert.equal(u.origin + u.pathname, 'https://www.alphavantage.co/query')
  assert.deepEqual([...u.searchParams.keys()], ['function', 'symbol', 'apikey'])
  const { signal, ...rest } = options
  assert.deepEqual(rest, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error' })
  assert.ok(signal)
})

test('weekly: meldingen van de dienst worden getypeerd en lekken niets', async () => {
  const cases = { daily: 'daglimiet', minute: 'minuutlimiet', oldMinute: 'minuutlimiet', badKey: 'sleutel', unknown: 'onbekend', premium: 'premium' }
  for (const [note, type] of Object.entries(cases)) await rejects(weekly('VWCE.DEX', KEY, answer(NOTES[note](KEY))), type)
  await rejects(weekly('VWCE.DEX', KEY, answer('', 429)), 'minuutlimiet')
  await rejects(weekly('VWCE.DEX', KEY, answer('', 500)), 'antwoord')
})

test('weekly: offline, time-out, afbreken en foute invoer', async () => {
  await rejects(weekly('VWCE.DEX', KEY, { fetch: async url => { throw new TypeError(`failed ${url}`) } }), 'offline')
  const hang = (url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error(url))))
  await rejects(weekly('VWCE.DEX', KEY, { fetch: hang, timeout: 5 }), 'offline')
  const abort = new AbortController()
  setTimeout(() => abort.abort(), 5)
  await rejects(weekly('VWCE.DEX', KEY, { fetch: hang, signal: abort.signal }), 'afgebroken')
  const never = () => assert.fail('geen aanvraag verwacht')
  await rejects(weekly('a&apikey=1', KEY, { fetch: never }), 'onbekend')
  await rejects(weekly('VWCE.DEX', '', { fetch: never }), 'sleutel')
})

test('weekly: vijandige antwoorden', async () => {
  const bad = [
    '<!DOCTYPE html><h1>fout</h1>', 'null', '[]', '{}', series('ANDER.DEX'), series('VWCE.DEX', {}), series('VWCE.DEX', []),
    series('VWCE.DEX', { '2026-03-13': row(-1) }),
    series('VWCE.DEX', { '2026-03-13': { ...row(1), '4. close': 'NaN' } }),
    series('VWCE.DEX', { '2026-03-13': { ...row(1), '4. close': '1e999' } }),
    series('VWCE.DEX', { '2026-03-13': { ...row(1), '5. adjusted close': '0' } }),
    series('VWCE.DEX', { '2026-03-13': null }),
    series('VWCE.DEX', { '2026-02-30': row(1) }),
    series('VWCE.DEX', { '2030-01-01': row(1) }),
    JSON.stringify(series('VWCE.DEX')).replace('2026-03-06', '__proto__'),
    series('VWCE.DEX', Object.fromEntries(Array.from({ length: 3001 }, (_, i) => [new Date(i * 864e5).toISOString().slice(0, 10), row(1)]))),
    JSON.stringify(series('VWCE.DEX')) + ' '.repeat(3e6),
  ]
  for (const body of bad) await rejects(weekly('VWCE.DEX', KEY, answer(body)), 'antwoord')
  await rejects(getJson('x', answer('{}', 200, { 'content-length': '9000000' })), 'antwoord')
  await rejects(getJson('x', { fetch: async () => ({ ok: true, status: 200, text: async () => 'x'.repeat(100) }), maxBytes: 10 }), 'antwoord')
  assert.equal({}.polluted, undefined)
})

test('splitsingen: wel bij een sprong, niet bij dividend', () => {
  const r = (date, close, adjusted, dividend = 0) => ({ date, close, adjusted, dividend })
  assert.deepEqual(detectSplits([r('a', 200, 100), r('b', 101, 101)]), [{ date: 'b', factor: 2 }])
  assert.deepEqual(detectSplits([r('a', 10, 100), r('b', 101, 101)]), [{ date: 'b', factor: 0.1 }])
  assert.deepEqual(detectSplits([r('a', 100, 75), r('b', 76, 76, 25)]), [])
})

test('symbolen: beursvertaling, voorkeur en pence', () => {
  const found = parseCandidates({ data: [
    listing('AAA', 'XNGS', 'USD'), listing('BBB', 'XMIL', 'EUR'), listing('CCC', 'XLON', 'GBp'), listing('DDD', 'XLON', 'EUR'),
    listing('EEE', 'XAMS', 'EUR'), listing('FFF', 'XETR', 'EUR'), listing('G&G', 'XETR', 'EUR'), listing('HHH', '__proto__', 'EUR'), listing('III', 'XETR', 'eur'), null,
  ] })
  assert.deepEqual(found.map(c => [c.symbol, c.currency]), [['FFF.DEX', 'EUR'], ['EEE.AMS', 'EUR'], ['DDD.LON', 'EUR'], ['AAA', 'USD'], ['CCC.LON', 'GBX']])
  assert.throws(() => parseCandidates({ code: 429 }), { type: 'minuutlimiet' })
  assert.throws(() => parseCandidates('<html>'), { type: 'antwoord' })
})

test('symbolen: verschillende namen worden niet stil gekozen', async () => {
  assert.ok(sameName('Vanguard FTSE All-World UCITS ETF', 'Vanguard FTSE All World'))
  assert.ok(!sameName('Vanguard FTSE All-World', 'Vanguard S&P 500'))
  const fake = fakeFetch({ td: { [A]: [listing('AAA', 'XETR', 'EUR', 'Vanguard FTSE All-World'), listing('BBB', 'XAMS', 'EUR', 'Vanguard S&P 500')] } })
  const found = await findSymbols(A, fake)
  assert.equal(found.choice, null)
  assert.equal(found.candidates.length, 2)
  const out = await run(fake, { benchmark: null })
  assert.equal(out.results[0].status, 'kiezen')
  assert.equal(out.requestsUsed, 0)
  assert.deepEqual(out.symbols, {})
})

test('wisselkoersen: eerdere datum binnen 10 dagen', async () => {
  const fake = fakeFetch({ fx: { '2026-03-02': { USD: 1.1 }, '2026-03-06': { USD: 1.2 } } })
  const rateOn = await eurRates(['USD'], '2026-02-17', '2026-03-18', fake)
  assert.equal(fake.calls[0].url, 'https://api.frankfurter.dev/v1/2025-12-15..2026-03-18?base=EUR&symbols=USD')
  assert.deepEqual(['2026-03-01', '2026-03-02', '2026-03-05', '2026-03-16', '2026-03-17'].map(d => rateOn('USD', d)), [null, 1.1, 1.1, 1.2, null])
  assert.equal(rateOn('CHF', '2026-03-06'), null)
  for (const body of ['<html>', { base: 'USD', rates: {} }, { base: 'EUR', rates: { '2026-03-02': { USD: -1 } } }, '{"base":"EUR","rates":{"__proto__":{"USD":1}}}'])
    await rejects(eurRates(['USD'], '2026-01-01', '2026-03-18', answer(body)), 'antwoord')
})

test('bijwerken: koersen, benchmark, tempo en alleen ISIN of symbool naar buiten', async () => {
  const fake = fakeFetch({ td: { [A]: [listing('VWCE', 'XETR', 'EUR')], [C]: [listing('AAPL', 'XNGS', 'USD', 'Apple Inc')] }, fx: { '2026-03-06': { USD: 1.25 }, '2026-03-13': { USD: 1.25 } } })
  const progress = []
  const out = await run(fake, {
    positions: [{ isin: A, name: 'Geheime Naam', quantity: 12.3456, cost: 9876.54 }, { isin: C, name: 'Ook Geheim', quantity: 777 }],
    onProgress: p => progress.push(p.done),
  })
  assert.deepEqual(out.results.map(r => r.status), ['ok', 'ok'])
  assert.equal(out.requestsUsed, 2, 'benchmark hergebruikt de reeks van het eigen fonds')
  assert.deepEqual(out.sleeps.filter(ms => ms === PACE_MS), [PACE_MS])
  assert.deepEqual(out.prices.find(p => p.isin === C && p.date === '2026-03-13'), { isin: C, date: '2026-03-13', price: 102, currency: 'USD', rate: 1.25 })
  assert.equal(out.benchmark.length, 3)
  assert.equal(priceSeries(out.benchmark)('2026-03-17'), 103)
  assert.equal(priceBook([], out.prices).get(C)[0].price, 80)
  assert.deepEqual(out.symbols[C], { symbol: 'AAPL', currency: 'USD', name: 'Apple Inc', type: 'ETF' })
  assert.deepEqual(progress, [1, 2, 3])
  for (const { url } of fake.calls) assert.ok(!/Geheim|12\.3456|9876|777|quantity|Naam/i.test(decodeURIComponent(url)), url)
  assert.deepEqual(fake.hosts('api.twelvedata.com').map(c => new URL(c.url).search), [`?symbol=${A}`, `?symbol=${C}`])
  assert.ok(!JSON.stringify(out).includes(KEY))

  const again = await run(fake, { positions: [{ isin: A }, { isin: C }], symbols: out.symbols, lastRun: out.lastRun })
  assert.deepEqual(again.results.map(r => r.status), ['al-bijgewerkt', 'al-bijgewerkt'])
  assert.equal(again.requestsUsed, 0)
})

test('bijwerken: daglimiet stopt netjes en bewaart het ontvangene', async () => {
  const fake = fakeFetch({ av: { 'BBB.DEX': NOTES.daily(KEY) } })
  const out = await run(fake, { positions: [{ isin: A }, { isin: B }, { isin: C }], symbols: { ...one(A, 'AAA.DEX'), ...one(B, 'BBB.DEX'), ...one(C, 'CCC.DEX') } })
  assert.deepEqual(out.results.map(r => r.status), ['ok', 'wacht', 'wacht'])
  assert.deepEqual([out.stopped, out.remaining, out.requestsUsed, out.prices.length], ['daglimiet', [B, C], 2, 3])
  assert.equal(out.benchmarkStatus.status, 'wacht')
  assert.deepEqual(Object.keys(out.lastRun), ['AAA.DEX'])
  assert.ok(!JSON.stringify(out).includes(KEY))
})

test('bijwerken: minuutlimiet een keer opnieuw, onbekend symbool gaat door, sleutel en offline stoppen', async () => {
  let n = 0
  const retry = await run(fakeFetch({ av: { 'AAA.DEX': () => n++ ? series('AAA.DEX') : NOTES.minute() } }), { symbols: one(A, 'AAA.DEX'), benchmark: null })
  assert.deepEqual([retry.results[0].status, retry.requestsUsed], ['ok', 2])
  assert.ok(retry.sleeps.includes(61000))

  const mixed = await run(fakeFetch({ av: { 'AAA.DEX': NOTES.unknown() } }), { positions: [{ isin: A }, { isin: B }], symbols: { ...one(A, 'AAA.DEX'), ...one(B, 'BBB.DEX') } })
  assert.deepEqual(mixed.results.map(r => r.status), ['fout', 'ok'])
  assert.ok(mixed.prices.every(p => p.isin === B))
  assert.equal(mixed.lastRun['AAA.DEX'], '2026-03-18')

  const bad = await run(fakeFetch({ av: { 'AAA.DEX': NOTES.badKey(KEY) } }), { symbols: one(A, 'AAA.DEX') })
  assert.deepEqual([bad.stopped, bad.requestsUsed], ['sleutel', 1])
  const off = await run({ fetch: async () => { throw new TypeError(KEY) } }, {})
  assert.equal(off.stopped, 'offline')
  assert.ok(!JSON.stringify(off).includes(KEY))
})

test('bijwerken: afbreken, pence, splitsing en storing van de wisselkoers', async () => {
  const abort = new AbortController()
  const stopped = await run(fakeFetch(), { positions: [{ isin: A }, { isin: B }], symbols: { ...one(A, 'AAA.DEX'), ...one(B, 'BBB.DEX') }, signal: abort.signal, sleep: async () => abort.abort() })
  assert.deepEqual([stopped.results.map(r => r.status), stopped.requestsUsed], [['ok', 'wacht'], 1])

  const pence = await run(fakeFetch({ fx: { '2026-03-06': { GBP: 0.8 }, '2026-03-13': { GBP: 0.8 } } }), { symbols: one(A, 'AAA.LON', 'GBX'), benchmark: null })
  assert.deepEqual(pence.prices[0], { isin: A, date: '2026-03-06', price: 1, currency: 'GBP', rate: 0.8 })

  const split = await run(fakeFetch({ av: { 'AAA.DEX': series('AAA.DEX', { '2026-03-06': row(200, 100), '2026-03-13': row(101) }) } }), { symbols: one(A, 'AAA.DEX') , benchmark: 'AAA.DEX' })
  assert.deepEqual(split.results[0].splits, [{ date: '2026-03-13', factor: 2 }])
  assert.equal(split.prices[0].price, 200, 'waardering op slotkoers')
  assert.equal(split.benchmark[0].value, 100, 'benchmark op gecorrigeerde koers')

  const noFx = await run(fakeFetch({ fx: () => reply('<html>') }), { symbols: one(A, 'AAA', 'USD'), benchmark: null })
  assert.deepEqual([noFx.results[0].status, noFx.requestsUsed, noFx.prices], ['fout', 0, []])
})

test('bijwerken: storing bij zoeken of wisselkoers houdt andere fondsen niet tegen', async () => {
  const fake = fakeFetch()
  const broken = async (url, options) => /twelvedata|frankfurter/.test(url) ? reply('', 429) : fake.fetch(url, options)
  const out = await run({ fetch: broken }, { positions: [{ isin: A }, { isin: B }, { isin: C }], symbols: { ...one(B, 'BBB', 'USD'), ...one(C, 'CCC.DEX') }, benchmark: null })
  assert.deepEqual(out.results.map(r => r.status), ['fout', 'fout', 'ok'])
  assert.deepEqual([out.stopped, out.requestsUsed], [null, 1])
})

test('samenvoegen: eigen koers blijft staan', () => {
  const mine = [{ isin: A, date: '2026-03-13', price: 1 }, { isin: A, date: '2026-03-06', price: 2, source: 'koersdienst' }]
  const copy = structuredClone(mine)
  const out = mergePrices(mine, [{ isin: A, date: '2026-03-13', price: 9 }, { isin: A, date: '2026-03-06', price: 8 }, { isin: A, date: '2026-03-17', price: 7 }])
  assert.deepEqual(out.map(p => p.price), [8, 1, 7])
  assert.deepEqual(mine, copy)
})
