import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { choose, complete, convert, download, euroRates, main, merge, wanted } from '../scripts/price-pack.mjs'
import { addMarket, fetchPack, pack, select, unpack } from '../src/prices/pack.js'
import { applyPack, emptyData, marketFunds, overview, priceProblems, putPrice, usablePrices } from '../src/app/model.js'
import { validateData } from '../src/storage/validate.js'

const now = Date.UTC(2026, 11, 23, 18) / 1000, q = (p, more) => ({ p, t: now - 60, ...more }), A = 'IE00B4L5Y983', B = 'DE0007164600', C = 'LU0274208692'
const reply = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

test('euro gaat voor, daarna de volgorde van beurzen', () => {
  const r = choose({ [A]: { XLON: { USD: q(130), GBX: q(9800) }, XFRA: { EUR: q(111) }, XAMS: { EUR: q(112.123456789) } }, [B]: { XLON: { GBp: q(250) } } }, now)
  assert.deepEqual(r[A], { price: 112.1235, currency: 'EUR', date: '2026-12-23', venue: 'XAMS', venues: 3 })
  assert.equal(r[B].currency, 'GBX')
})
test('percentages, onbekende beurzen en foute waarden doen niet mee', () => {
  const r = choose({ [A]: { XSTU: { '': q(99, { unit: 'percent' }) } }, [B]: { XOFF: { EUR: q(1) }, XEUR: { EUR: q(2) } }, [C]: { XETR: { EUR: q(-1) }, XFRA: { EUR: { p: 5, t: now + 1e6 } }, XMUN: { EUR: { p: '5', t: null } } }, XX: { XETR: { EUR: q(1) } } }, now)
  assert.deepEqual(r, {})
  assert.throws(() => choose([]))
})
test('alleen één beurs: hefboomproduct weg, Ierse en Luxemburgse fondsen blijven', () => {
  assert.deepEqual([[A, { venues: 1 }], [B, { venues: 1 }], [B, { venues: 2 }]].map(wanted), [true, false, true])
})
test('inpakken en uitpakken, en oude koersen verlopen', () => {
  const p = { [A]: { price: 1.5, currency: 'EUR', venue: 'XETR', date: '2026-12-23' }, [B]: { price: 2, currency: 'EUR', venue: 'XETR', date: '2026-12-01' }, [C]: { price: 3, currency: 'USD', venue: 'XLON', date: '2026-10-01' } }
  assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(p, { USD: 1.2 }, '2026-12-23')))), { at: '2026-12-23', rates: { EUR: 1, USD: 1.2 }, prices: p })
  assert.deepEqual(Object.keys(merge(p, { [A]: { ...p[A], price: 9 } }, '2026-12-23')), [A, B])
  assert.equal(merge(p, { [A]: { ...p[A], price: 9 } }, '2026-12-23')[A].price, 9)
  assert.throws(() => unpack({ version: 2 }))
})
test('de sleutel staat niet in het adres en nooit in een fout', async () => {
  const key = 'geheim-voorbeeld'; let seen
  await download(key, { fetch: async (url, o) => { seen = [String(url), o]; return new Response('{}') } })
  assert.ok(!seen[0].includes(key)); assert.equal(seen[1].headers.Authorization, `Bearer ${key}`); assert.equal(seen[1].redirect, 'error')
  for (const fetch of [reply('x', 401), reply('x', 429), reply('x', 500), reply('geen json'), async () => { throw new Error(key) }]) await assert.rejects(download(key, { fetch }), e => !e.message.includes(key) && !e.cause)
  await assert.rejects(download('', { fetch: reply({}) }), /geen geldige sleutel/)
})
test('een half antwoord vervangt niets', async () => {
  assert.throws(() => complete({ a: 1 }, {})); assert.throws(() => complete(Object.fromEntries(Array(6000).fill().map((_, i) => [i, 1])), Object.fromEntries(Array(20000).fill().map((_, i) => [i, 1]))))
  const dir = mkdtempSync(path.join(tmpdir(), 'pakket-')), file = path.join(dir, 'p.json'), t = Date.now() / 1000 - 60
  try {
    const fetch = async url => new Response(JSON.stringify(String(url).includes('frankfurter') ? { base: 'EUR', rates: { USD: 1.1 } } : { [A]: { XETR: { EUR: { p: 10, t } } }, [B]: { XETR: { EUR: { p: 10, t } } } }))
    const r = await main('voorbeeldsleutel', file, null, { fetch, least: 1 })
    assert.deepEqual([Object.keys(r.all).length, Object.keys(unpack(JSON.parse(readFileSync(file, 'utf8'))).prices)], [2, [A]])
    await assert.rejects(main('voorbeeldsleutel', file, file, { fetch }), /vorige pakket/)
  } finally { rmSync(dir, { recursive: true }) }
})
test('pence worden ponden; zonder wisselkoers valt een koers af', async () => {
  const q = currency => ({ price: 250, currency, venue: 'XLON', date: '2026-12-23' }), r = convert({ [A]: q('GBX'), [B]: q('TRY'), [C]: q('EUR') }, { GBP: 0.85 })
  assert.deepEqual([r[A].price, r[A].currency, r[B], r[C].price], [2.5, 'GBP', undefined, 250])
  await assert.rejects(euroRates({ fetch: reply({}, 500) }), /wisselkoersen/); await assert.rejects(euroRates({ fetch: reply({ base: 'USD', rates: { USD: 1 } }) }))
})

// ---- in de app ----
const today = '2026-12-26', buy = (isin, quantity, unit, date = '2026-01-05') => ({ type: 'BUY', date, time: '10:00', isin, name: 'Fonds ' + isin.slice(0, 2), quantity, price: unit, currency: 'EUR', valueInBaseCurrency: quantity * unit, feeInBaseCurrency: 0, orderId: isin + date })
const own = acts => ({ ...emptyData(), sources: [{ id: 'x', kind: 'degiro', name: 'Rekening', import: { activities: acts, issues: [], report: { total: 1, processed: 1, ignored: {}, ignoredTotal: 0, issueRows: 0 } } }] })
const file = (prices, at = '2026-12-24') => unpack(pack(prices, { USD: 1.25 }, at)), at = (price, currency = 'EUR', date = '2026-12-23') => ({ price, currency, venue: 'XETR', date })

test('alleen eigen fondsen worden bewaard, omgerekend naar euro, en geven een actuele waarde', () => {
  const data = own([buy(A, 10, 100), buy(C, 4, 50)]), next = applyPack(data, file({ [A]: at(120), [B]: at(9), [C]: at(75, 'USD') }), today)
  assert.deepEqual(next.market.prices.map(p => p.isin), [A, C]); assert.deepEqual([next.market.day, next.market.at], [today, '2026-12-24'])
  const o = overview(next, today); assert.equal(o.current, true); assert.ok(Math.abs(o.value - (1200 + 4 * 60)) < 0.01)
  assert.equal(overview(data, today).current, false)
  assert.deepEqual(marketFunds({ ...data, funds: [{ isin: B, name: 'x' }] }, today).sort(), [A, B, C].sort())
})
test('eigen koers gaat voor op dezelfde dag; een sterk afwijkende koers telt niet', () => {
  let d = applyPack(own([buy(A, 10, 100, '2026-12-20')]), file({ [A]: at(101) }), today)
  assert.equal(usablePrices(putPrice(d, A, '2026-12-23', 99)).filter(p => p.isin === A).map(p => p.price).join(), '99')
  d = applyPack(own([buy(A, 10, 100, '2026-12-20')]), file({ [A]: at(10) }), today)
  assert.ok(priceProblems(d).wrongMarket.has(A)); assert.deepEqual(usablePrices(d), [])
})
test('hooguit één koers per week, de nieuwste blijft', () => {
  const p = (date, price) => ({ isin: A, date, price, currency: 'EUR', rate: 1 })
  assert.deepEqual(addMarket([p('2026-12-14', 1), p('2026-12-21', 2)], [p('2026-12-23', 3)]).map(x => [x.date, x.price]), [['2026-12-14', 1], ['2026-12-23', 3]])
  assert.deepEqual(select(file({ [A]: at(1) }), [A, A, 'onzin', B]).length, 1)
})
test('een fout of vreemd bestand wordt geweigerd', async () => {
  const good = pack({ [A]: at(5) }, { USD: 1.2 }, '2026-12-23'), now = new Date('2026-12-24T12:00:00Z')
  let seen; const r = await fetchPack({ now, fetch: async (url, o) => { seen = [url, o]; return new Response(JSON.stringify(good)) } })
  assert.equal(r.prices[A].price, 5); assert.ok(!seen[0].includes('?') && seen[1].credentials === 'omit' && seen[1].referrerPolicy === 'no-referrer')
  for (const bad of [{ ...good, version: 2 }, { ...good, at: '2027-01-05' }, { ...good, rates: { USD: -1 } }, { ...good, groups: { 'EUR|XETR|2026-12-23': [A] } }, { ...good, groups: { 'EUR|XETR|2026-12-23': [A, '5'] } }, { ...good, groups: { 'EUR|XETR|2026-12-23': ['<b>', 5] } }, { ...good, groups: { 'CHF|XETR|2026-12-23': [A, 5] } }, { ...good, groups: { 'EUR|XETR|2027-02-01': [A, 5] } }, null, []])
    await assert.rejects(fetchPack({ now, fetch: reply(bad) }), e => e.type === 'antwoord')
})
test('opslag: oude gegevens zonder dagkoersen, en strenge controle', () => {
  const { market, ...old } = emptyData()
  assert.deepEqual(validateData(old).market, market); assert.equal(market.auto, false)
  const filled = applyPack(own([buy(A, 1, 100)]), file({ [A]: at(101) }), today).market
  assert.deepEqual(validateData({ ...emptyData(), market: filled }).market, filled)
  assert.throws(() => validateData({ ...emptyData(), market: { ...market, extra: 1 } })); assert.throws(() => validateData({ ...emptyData(), market: { ...market, prices: [{ isin: A }] } }))
  assert.deepEqual(usablePrices(old), [])
})
