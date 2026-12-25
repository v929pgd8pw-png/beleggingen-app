import test from 'node:test'
import assert from 'node:assert/strict'
import * as model from '../src/app/model.js'
import { readFile, addFile, mergeAureus, suggestTarget, removeSource, renameSource, fromReport } from '../src/app/accounts.js'
import { combine, degiroAccount, aureusAccount, aureusFlows, aureusStart, checkDates } from '../src/engine/portfolio.js'
import { importAureus } from '../src/import/aureus.js'
import { validateData } from '../src/storage/validate.js'
import { demoState, demoCsv } from '../src/app/demo.js'
import { createStore, memoryBackend } from '../src/storage/db.js'
import { aureusReport } from './fixtures/aureus.mjs'
import { act } from './helpers.js'

const TODAY = '2031-04-15', A = 'XFFICTIEA005'
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
let n = 0
const id = () => `id-${++n}`
const file = async (options = {}) => readFile(aureusReport(options), 'x')
const add = (data, f, target = suggestTarget(data.sources, f)) => addFile(data, f, target, '', id)

test('bestandssoort volgt uit de inhoud; rekeningnummer en rekeningregels worden niet bewaard', async () => {
  const pdf = await file()
  assert.equal(pdf.kind, 'aureus')
  assert.equal(pdf.data.account, '999')
  const text = JSON.stringify(pdf.data)
  assert.ok(!/(?<![\d.])(99999999|88888888)|Effectenrekening|Testpersoon/.test(text), 'nummer of naam bewaard')
  assert.ok(pdf.data.positions.some(p => p.cash && p.name === 'Liquiditeiten'))
  const csv = await readFile(new TextEncoder().encode(demoCsv('2026-06-15')), 'x')
  assert.equal(csv.kind, 'degiro')
  await assert.rejects(readFile(new TextEncoder().encode('a,b\n1,2'), 'x'))
  const { data } = add(model.emptyData(), pdf)
  assert.deepEqual(validateData(structuredClone(data)), data)
  assert.equal(data.sources[0].name, 'Auréus …999')
})

/** Een rapport over 2030, zoals dat er begin 2031 uit had gezien. */
const older = () => file({
  asOf: '31 december 2030', periodStart: '01 januari 2030', without: ['fundB'],
  edit: d => {
    d.months = [['2030 december', 9900, 0, 0, 100, 10000, 1.01, -2]]
    d.years = [['2029', 0, 9000, 0, 500, 9500, 5.56, 5.56], ['2030', 9500, 1000, 300, -200, 10000, -2, 3.45]]
    d.total = 10000
    d.positions[3][2][0].value = 0
  },
})

test('rapporten van dezelfde rekening vullen elkaar aan; nieuwste levert posities; botsende cijfers blokkeren', async () => {
  const [a, b] = [await older(), await file()]
  let data = add(model.emptyData(), a).data
  assert.equal(suggestTarget(data.sources, b), data.sources[0].id)
  data = add(data, b).data
  assert.equal(data.sources.length, 1)
  const s = data.sources[0]
  assert.deepEqual(s.months.map(m => m.month), ['2030-12', '2031-01', '2031-02', '2031-03'])
  assert.deepEqual(s.years.map(y => y.year), [2029, 2030, 2031])
  assert.equal(s.asOf, '2031-03-31')
  assert.equal(s.contents.length, 2)
  // ouder rapport erachteraan verandert de posities niet
  assert.deepEqual(add(data, a).data.sources[0].positions, s.positions)
  assert.deepEqual(validateData(structuredClone(data)), data)
  const clash = await file({ asOf: '30 april 2031', edit: d => { d.months[1][4] = -300.5; d.months[1][5] = 10149.75 } })
  const merged = mergeAureus(s, { ...s, ...clash.data, id: s.id, name: s.name })
  assert.match(merged.error, /februari 2031/)
  assert.match(add(data, clash).error, /Nieuwe rekening/)
  assert.equal(addFile(data, clash, '', 'Tweede', id).data.sources.length, 2)
  assert.match(mergeAureus(s, { ...s, account: '111' }).error, /eindigt anders/)
})

test('stortingen zonder datum: maanden halverwege, jaren beperken het rendement tot vanaf een datum', async () => {
  const { data } = add(model.emptyData(), await file())
  const s = data.sources[0]
  assert.equal(aureusStart(s), '2029-03-01')
  const flows = aureusFlows(s)
  assert.deepEqual(flows.map(f => [f.period, f.kind, f.amount, f.status]), [
    ['2029', 'in', 9000, 'onbekend'], ['2030', 'in', 1000, 'onbekend'], ['2030', 'uit', 300, 'onbekend'],
    ['2031-02', 'in', 500, 'aanname'], ['2031-02', 'uit', 200, 'aanname'],
  ])
  assert.deepEqual(flows[3].entries, [['2031-02-15', 500]])
  let c = combine([aureusAccount(s)], TODAY)
  assert.deepEqual([c.from, c.limited, c.assumed, c.returns.kind], ['2030-12-31', true, true, 'periode'])
  assert.ok(c.returns.value > -0.1 && c.returns.value < 0.1)
  // alle datums ingevuld: rendement vanaf het begin
  const dated = { ...s, flows: [{ period: '2029', kind: 'in', date: '2029-03-05', amount: 9000 }, { period: '2030', kind: 'in', date: '2030-02-01', amount: 400 }, { period: '2030', kind: 'in', date: '2030-05-01', amount: 600 }, { period: '2030', kind: 'uit', date: '2030-06-01', amount: 300 }] }
  c = combine([aureusAccount(dated)], TODAY)
  assert.deepEqual([c.from, c.limited, c.returns.kind], [null, false, 'jaar'])
  assert.deepEqual(c.years.map(y => y.year), [2029, 2030, 2031])
  // bedragen die niet optellen tellen niet
  assert.equal(aureusFlows({ ...s, flows: [{ period: '2029', kind: 'in', date: '2029-03-05', amount: 8000 }] })[0].status, 'onbekend')
  assert.equal(checkDates(flows[0], [{ date: '2029-03-05', amount: 9000 }]), '')
  assert.match(checkDates(flows[0], [{ date: '2029-03-05', amount: 8999 }]), /tellen niet op/)
  assert.match(checkDates(flows[0], [{ date: '2030-03-05', amount: 9000 }]), /periode/)
})

const buy = (date, q, price, orderId, isin = A) => act('BUY', date, q * price, 0, { quantity: q, price, orderId, isin })
const imported = acts => ({ activities: acts, issues: [], report: { total: acts.length, processed: acts.length, ignored: {}, ignoredTotal: 0, issueRows: 0 }, first: acts[0].date, last: acts.at(-1).date, at: 'x' })

test('twee DEGIRO-rekeningen: zelfde order-id en ISIN tellen op, kostprijs blijft per rekening', () => {
  let data = model.applyImport(model.emptyData(), imported([buy('2030-01-02', 10, 10, 'o1')]))
  data = model.applyImport(data, imported([buy('2030-01-02', 5, 20, 'o1'), { ...buy('2030-06-03', 5, 30, 'o2'), type: 'SELL' }]), '', 'Partner')
  assert.deepEqual(data.sources.map(s => s.name), ['DEGIRO', 'Partner'])
  const held = model.heldPositions(data, TODAY)
  assert.deepEqual([held.length, held[0].quantity, held[0].cost], [1, 10, 100])
  data = model.putPrice(data, A, TODAY, 40)
  const o = model.overview(data, TODAY)
  assert.deepEqual([o.value, o.combined.parts.map(p => p.value), o.positions[0].value], [400, [400, 0], 400])
  assert.deepEqual(validateData(structuredClone(data)), data)
  data = model.putTotal(data, TODAY, 7, data.sources[1].id)
  assert.equal(model.overview(data, TODAY).value, 407)
  const removed = removeSource(data, data.sources[1].id)
  assert.deepEqual([removed.sources.length, removed.totals], [1, []])
  assert.equal(renameSource(data, data.sources[0].id, 'Mijn').sources[0].name, 'Mijn')
})

test('samengestelde reeks van een rekening geeft hetzelfde rendement als de enkele rekening', () => {
  const data = demoState('2026-06-15').data
  const single = { ...data, sources: [data.sources[0]], groups: [] }
  const o = model.overview(single, '2026-06-15')
  const c = combine([degiroAccount(single.sources[0], model.usablePrices(single))], '2026-06-15')
  near(c.returns.value, o.returns.value)
  assert.equal(c.series.at(-1).value, o.value)
})

test('totaal: per rekening met peildatum; zonder actuele waarde niet als volledig; oud rapport telt niet mee', async () => {
  let data = add(model.emptyData(), await file()).data
  data = model.applyImport(data, imported([buy('2030-01-02', 10, 10, 'o1')]), '', 'DEGIRO')
  let o = model.overview(data, TODAY)
  assert.deepEqual([o.value, o.combined.total.missing, o.combined.total.value], [null, ['DEGIRO'], 10124.75])
  data = model.putPrice(data, A, TODAY, 12)
  o = model.overview(data, TODAY)
  assert.deepEqual([o.value, o.asOf, o.combined.total.differ, o.combined.total.missing], [10244.75, '2031-03-31', true, []])
  o = model.overview(data, '2031-06-01')
  assert.ok(o.combined.parts[0].old && o.combined.total.missing.includes('Auréus …999'))
  // gezamenlijke reeks: alleen datums waarop beide bekend zijn
  o = model.overview(model.putPrice(model.putPrice(data, A, '2030-12-31', 11), A, '2031-03-31', 12), TODAY)
  assert.deepEqual(o.combined.series.filter(p => p.date >= '2030-01-02').map(p => p.date), ['2030-12-31', '2031-03-31'])
  near(o.combined.series.at(-1).value, 10244.75)
})

test('verdeling: fondsen van de beheerder tellen mee maar worden niet voorgesteld; bedrijven over alles', async () => {
  let data = add(model.emptyData(), await file()).data
  const managed = model.managedPositions(data)
  assert.equal(managed.length, 3)
  data.groups = [{ id: 'g', naam: 'Aandelen', streef: 50, isins: [managed[0].isin], voorkeur: '' }, { id: 'h', naam: 'Eigen', streef: 50, isins: [A], voorkeur: A }]
  data = model.putPrice(data, A, TODAY, 10)
  const r = model.purchase(data, TODAY, 10000, 0)
  assert.deepEqual([r.groups[0].isin, r.groups[0].units], [null, null])
  assert.match(r.groups[0].reason, /vermogensbeheerder/)
  assert.ok(r.groups[1].units > 0)
  const view = model.companyView(data, TODAY)
  const names = view.companies.map(c => c.name)
  assert.ok(names.includes('Voorbeeld Chips (A)') && !names.some(x => /ETF|Liquiditeiten/.test(x)), names.join())
  near(view.companies.find(c => c.name === 'Proefpharma').total, 6000 * 0.167, 1e-6)
  assert.ok(view.unknownShare > 0.3 && view.sectors.some(s => s.name === 'IT'))
  // een actief fonds binnen het fonds is geen bedrijf, ook als de naam dat niet verraadt
  const active = structuredClone(data)
  Object.assign(active.sources[0].contents.flatMap(f => f.lines).find(l => l.name === 'Proefpharma'), { group: 'Actief', sub: 'Actief' })
  assert.ok(!model.companyView(active, TODAY).companies.some(c => c.name === 'Proefpharma'))
  // een rechtstreekse DEGIRO-positie is pas een bedrijf als de soort dat zegt
  let own = model.applyImport(model.emptyData(), imported([buy('2031-04-10', 2, 50, 'o1')]))
  assert.equal(model.companyView(own, TODAY).companies.length, 0)
  assert.equal(model.companyView({ ...own, types: { [A]: 'aandeel' } }, TODAY).companies.length, 1)
  own = { ...own, symbols: { [A]: { symbol: 'X', currency: 'EUR', name: 'x', type: 'Common Stock', confirmed: false } } }
  assert.equal(model.companyView(own, TODAY).companies.length, 1)
  const proxy = { [A]: { lines: [{ name: 'Testconcern', weight: 0.6 }], source: 'verzonnen', asOf: TODAY, proxyOf: 'Verzonnen ETF' } }
  const through = model.companyView(own, TODAY, proxy)
  assert.deepEqual([through.companies[0].name, through.coverage[0].proxyOf], ['Testconcern', 'Verzonnen ETF'])
})

test('koersen: pas na bevestiging, eigen koers gaat voor, vreemde valuta, afwijking en splitsing blokkeren', async () => {
  const base = model.applyImport(model.emptyData(), imported([buy('2031-03-03', 10, 80, 'o1')]))
  const out = {
    symbols: { [A]: { symbol: 'AAA', currency: 'USD', name: 'Verzonnen', type: 'ETF' } }, results: [{ isin: A, status: 'ok', splits: [] }], lastRun: { AAA: TODAY },
    prices: [{ isin: A, date: '2031-04-11', price: 120, currency: 'USD', rate: 1.2 }], benchmark: [{ date: '2031-04-11', value: 100 }],
  }
  let data = model.applyQuotes(base, out, {})
  assert.equal(data.symbols[A].confirmed, false)
  assert.equal(model.latestPrice(data, A, TODAY).price, 80, 'onbevestigd telt niet')
  data = model.setSymbol(data, A, data.symbols[A])
  assert.equal(model.latestPrice(data, A, TODAY).price, 100, 'dollars omgerekend')
  assert.deepEqual(validateData(structuredClone(data)), data)
  assert.equal(model.applyQuotes(model.putPrice(data, A, '2031-04-11', 90), out, data.symbols).prices.find(p => p.date === '2031-04-11').price, 90)

  const far = { ...data, prices: [...data.prices, { isin: A, date: '2031-03-07', price: 240, source: 'koersdienst', currency: 'USD', rate: 1.2 }] }
  assert.ok(model.priceProblems(far).wrong.has(A))
  assert.equal(model.latestPrice(far, A, TODAY).price, 80)

  const split = { ...data, quotes: { ...data.quotes, splits: [{ isin: A, date: '2031-04-01', factor: 2 }] } }
  assert.deepEqual(model.priceProblems(split).splits.map(s => s.held), [true])
  assert.equal(model.latestPrice(split, A, TODAY).price, 80)
  // staat de splitsing in de transacties, dan is er niets aan de hand
  const shown = model.applyImport(split, imported([buy('2031-03-03', 10, 80, 'o1'), buy('2031-04-01', 10, 0.001, 'o2')]))
  assert.deepEqual(model.priceProblems(shown).splits, [])
  assert.deepEqual(model.setSymbol(data, A, null).prices, [])
  assert.deepEqual(model.setSymbol(data, A, { symbol: 'BBB', currency: 'EUR' }).quotes.lastRun, {})

  assert.deepEqual(model.quoteRequest(data, TODAY), { positions: [{ isin: A }], from: '2031-03-03' })
  const sold = model.applyImport(base, imported([buy('2031-03-03', 1, 80, 'o1'), { ...buy('2031-03-10', 1, 80, 'o2'), type: 'SELL' }]))
  assert.equal(model.quoteRequest(sold, TODAY).positions.length, 1)
})

test('de sleutel staat los van de gegevens en gaat met alles wissen weg', async () => {
  const store = createStore(memoryBackend())
  const state = await store.load()
  await store.setKey('GEHEIM123')
  const saved = await store.save(state)
  assert.ok(!JSON.stringify(saved).includes('GEHEIM123'))
  assert.equal(await store.getKey(), 'GEHEIM123')
  await store.wipe()
  assert.equal(await store.getKey(), '')
})

test('rapport zonder kosten of nummer blijft geldig', async () => {
  const r = await importAureus(aureusReport({ without: ['mutations', 'history', 'fundA', 'fundB'] }))
  const data = addFile(model.emptyData(), { kind: 'aureus', data: fromReport({ ...r, account: null }) }, '', 'Naamloos', id).data
  assert.equal(data.sources[0].account, '')
  assert.deepEqual(validateData(structuredClone(data)), data)
})
