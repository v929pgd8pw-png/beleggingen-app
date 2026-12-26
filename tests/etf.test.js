import test from 'node:test'
import assert from 'node:assert/strict'
import { INDEXES, addProfiles, etfContents, etfFunds, setPicks, suggestIndex, wantedProfiles } from '../src/app/etf.js'
import { companyName, fetchProfiles, parseProfile } from '../src/prices/profile.js'
import { spreadView, setSplit } from '../src/app/spread.js'
import { demoState, DEMO_FUNDS } from '../src/app/demo.js'
import { emptyData } from '../src/app/model.js'
import { validateData } from '../src/storage/validate.js'

const TODAY = '2026-06-15', KEY = 'PROEF123', [A, B] = DEMO_FUNDS.map(f => f.isin)
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} is niet ${b}`)
const body = (holdings, sectors = []) => ({
  last_updated: '2026-06-12 00:01 UTC', holdings: holdings.map(([symbol, description, weight]) => ({ symbol, description, weight })),
  sectors: sectors.map(([sector, weight]) => ({ sector, weight })),
})
const FULL = body([['AAA', 'VERZONNEN CHIPS INC CLASS A', '0.5'], ['AAB', 'VERZONNEN CHIPS INC CLASS C', '0.1'], ['n/a', 'PROEFBANK NV', '0.3'], ['n/a', 'CASH', '0.02'], ['n/a', 'US DOLLAR', '0.01'], ['BBB', 'n/a', '0.05'], ['n/a', 'n/a', '0.02']],
  [['INFORMATION TECHNOLOGY', '0.6'], ['FINANCIALS', '0.3'], ['IETS NIEUWS', '0.1']])
const only = () => { const d = demoState(TODAY).data; return { ...d, sources: [d.sources[0]], splits: {} } }
const reply = (map, seen = []) => async url => { const s = new URL(url).searchParams.get('symbol'); seen.push(s); return new Response(JSON.stringify(map[s] ?? {})) }
const run = (wanted, map, seen, more) => fetchProfiles({ wanted, key: KEY, today: TODAY, fetch: reply(map, seen), sleep: async () => {}, ...more })

test('voorstel op naam; fondsen met een eigen selectie krijgen er geen', () => {
  const cases = {
    'Vanguard FTSE All-World UCITS ETF USD Acc': 'wereld', 'iShares MSCI ACWI UCITS ETF': 'wereld', 'iShares Core MSCI World UCITS ETF': 'ontwikkeld', 'Vanguard FTSE Developed World': 'ontwikkeld',
    'iShares Core MSCI EM IMI UCITS ETF': 'opkomend', 'Vanguard FTSE Emerging Markets': 'opkomend', 'Vanguard S&P 500 UCITS ETF': 'sp500', 'Invesco EQQQ NASDAQ-100': 'nasdaq', 'iShares Core MSCI Europe': 'europa', 'iShares STOXX Europe 600': 'europa',
    'SPDR MSCI AllCntryWrld UCITS ETF': 'wereld', 'Proefhuis Emerging Markets Fund I': null, 'Proef EM Frontier R': null, 'MSCI Emerging Markets Debt': null,
    'Vanguard FTSE All-World High Dividend Yield': null, 'iShares MSCI World Small Cap': null, 'iShares MSCI World ESG Screened': null, 'Xtrackers MSCI World ex USA': null, 'iShares MSCI World Momentum Factor': null, 'iShares Global Clean Water': null, 'iShares Core Euro Govt Bond': null,
  }
  for (const [name, id] of Object.entries(cases)) assert.equal(suggestIndex(name), id, name)
})

test('antwoord lezen: aandelensoorten samen, geld en onbekende regels eruit', () => {
  const p = parseProfile(FULL, TODAY)
  assert.deepEqual(p, { asOf: '2026-06-12', lines: [['VERZONNEN CHIPS INC', 0.5, 'AAA'], ['VERZONNEN CHIPS INC', 0.1, 'AAB'], ['PROEFBANK NV', 0.3, ''], ['BBB', 0.05, 'BBB']], sectors: { it: 0.6, fin: 0.3 } })
  assert.deepEqual(['X CORP ORDINARY SHARES CLASS A', 'NEB NV SHS CLASS-A-', 'CLASSIC CARS PLC', 'Y INC'].map(companyName), ['X CORP', 'NEB NV', 'CLASSIC CARS PLC', 'Y INC'])
  assert.throws(() => parseProfile({}, TODAY), e => e.type === 'onbekend')
  assert.throws(() => parseProfile({ holdings: [{ symbol: 'A', description: 'A', weight: '-1' }] }, TODAY), e => e.type === 'onbekend')
  assert.throws(() => parseProfile({ holdings: Array(6001).fill({}) }, TODAY), e => e.type === 'antwoord')
})

test('ophalen: tweede symbool alleen als het eerste niet volstaat; stopt bij de daglimiet zonder sleutel in de uitkomst', async () => {
  let seen = []
  assert.deepEqual([Object.keys((await run([['ACWI', 'VT']], { ACWI: FULL }, seen)).profiles), seen], [['ACWI'], ['ACWI']])
  seen = []
  const half = body([['AAA', 'VERZONNEN CHIPS INC', '0.4']])
  const both = await run([['ACWI', 'VT'], ['QQQ']], { ACWI: half, VT: FULL }, seen)
  assert.deepEqual([seen, Object.keys(both.profiles), both.failed, both.requests], [['ACWI', 'VT', 'QQQ'], ['ACWI', 'VT'], ['QQQ'], 3])
  const limit = await run([['QQQ'], ['URTH']], { QQQ: FULL, URTH: { Information: `We have detected your API key as ${KEY} and our standard rate limit is 25 requests per day.` } })
  assert.deepEqual([limit.stopped, Object.keys(limit.profiles)], ['daglimiet', ['QQQ']])
  assert.ok(!JSON.stringify(limit).includes(KEY))
  const abort = new AbortController(); abort.abort()
  assert.equal((await run([['QQQ']], {}, [], { signal: abort.signal })).stopped, 'afgebroken')
})

test('bedrijven en sectoren tellen mee; eigen invoer gaat voor; alles telt op tot het totaal', async () => {
  let data = setPicks(only(), { [A]: 'sp500', [B]: '' })
  assert.deepEqual(wantedProfiles(data, TODAY), [['IVV', 'SPY']])
  data = addProfiles(data, (await run(wantedProfiles(data, TODAY), { IVV: FULL })).profiles)
  assert.deepEqual([wantedProfiles(data, TODAY), wantedProfiles(data, '2026-08-01')], [[], [['IVV', 'SPY']]])
  const v = spreadView(data, TODAY, etfContents(data)), value = v.positions.find(p => p.isin === A).value, get = (rows, id) => rows.find(r => r.id === id)?.value ?? 0
  near(v.companies[0].total, value * 0.6); assert.equal(v.companies[0].name, 'VERZONNEN CHIPS INC')
  near(get(v.sectors, 'it'), value * 0.6); near(get(v.sectors, 'fin'), value * 0.3); near(get(v.regions, 'na'), value)
  for (const rows of [v.regions, v.sectors]) near(rows.reduce((t, r) => t + r.value, 0), v.total, 1e-4)
  assert.match(v.coverage.find(c => c.isin === A).proxyOf, /^IVV: /)
  const own = setSplit(data, A, { regions: { eu: 100 }, sectors: { zorg: 100 } }), w = spreadView(own, TODAY, etfContents(own))
  near(get(w.sectors, 'zorg'), value); near(get(w.regions, 'eu'), value); assert.equal(get(w.sectors, 'it'), 0)
  // andere keuze: de oude inhoud verdwijnt
  assert.deepEqual(addProfiles(setPicks(data, { [A]: '' }), {}).etf.profiles, {})
  assert.equal(etfContents(only()), null)
})

test('los aandeel en ETF: samen bij hetzelfde beurssymbool en dezelfde naam, anders niet', async () => {
  let data = setPicks(only(), { [A]: 'sp500' })
  data = addProfiles(data, (await run([['IVV']], { IVV: FULL })).profiles)
  data.types = { [B]: 'aandeel' }
  const view = symbol => spreadView({ ...data, symbols: { [B]: symbol } }, TODAY, etfContents(data)).companies.find(c => c.direct > 0)
  const s = { symbol: 'AAA', currency: 'USD', name: 'Verzonnen Chips Inc', type: 'Common Stock', confirmed: true }
  assert.ok(Object.keys(view(s).via).length === 1)
  for (const other of [{ ...s, name: 'Heel iets anders' }, { ...s, confirmed: false }, { ...s, symbol: 'AAA.DEX' }]) assert.equal(Object.keys(view(other).via).length, 0)
  assert.ok(!etfFunds(data, TODAY).some(f => f.isin === B))
})

test('bewaren: oude gegevens geldig, onbekende keuzes en wegingen geweigerd', async () => {
  let data = setPicks(only(), { [A]: 'sp500', [B]: 'bestaat-niet' })
  assert.deepEqual(data.etf.picks, { [A]: 'sp500' })
  data = addProfiles(data, (await run([['IVV']], { IVV: FULL })).profiles)
  assert.deepEqual(validateData(structuredClone(data)).etf, data.etf)
  const { etf, ...old } = emptyData()
  assert.deepEqual(validateData(old).etf, etf)
  for (const bad of [{ picks: { [A]: 'x' }, profiles: {} }, { picks: {}, profiles: { EVIL: data.etf.profiles.IVV } }, { picks: {}, profiles: { IVV: { ...data.etf.profiles.IVV, lines: [['a', 2, '']] } } }])
    assert.throws(() => validateData({ ...data, etf: bad }))
  assert.equal(new Set(INDEXES.flatMap(i => i.symbols)).size, INDEXES.flatMap(i => i.symbols).length)
})
