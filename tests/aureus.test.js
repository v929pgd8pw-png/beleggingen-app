import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { extractPdf, toRows, LIMITS } from '../src/import/pdf.js'
import { importAureus } from '../src/import/aureus.js'
import { ImportError } from '../src/import/degiro.js'
import { aureusReport, buildPdf, text } from './fixtures/aureus.mjs'

const codes = (r, severity) => [...new Set(r.issues.filter(i => i.severity === severity).map(i => i.code))].sort()

test('volledig rapport: historie, posities, fondsinhoud en kosten, zonder meldingen', async () => {
  const r = await importAureus(aureusReport())
  assert.deepEqual(r.issues, [])
  assert.deepEqual([r.kind, r.account, r.periodStart, r.asOf, r.total, r.startMonth], ['aureus', '99999999', '2031-01-01', '2031-03-31', 10124.75, 'mrt-2029'])
  assert.deepEqual(r.months.map(m => m.month), ['2031-01', '2031-02', '2031-03'])
  assert.deepEqual(r.months[1], { month: '2031-02', begin: 10150.25, deposits: 500, withdrawals: 200, result: -400.5, end: 10049.75, twr: -3.9 / 100, twrCumulative: -2.46 / 100 })
  assert.deepEqual(r.years.map(y => [y.year, y.end]), [[2029, 9500], [2030, 10000], [2031, 10124.75]])

  assert.deepEqual(r.positions.map(p => [p.name, p.category, p.sub, p.quantity, p.price, p.value, p.cash]), [
    ['Proeffonds Aandelen (Demo)', 'Aandelen', 'Actief', 512.345, 11.71, 6000, false],
    ['Proeffonds Rente', 'Obligaties', 'Staats / Supranationaal', 300.5, 10.03, 3000, false],
    ['Los Fonds 2', 'Alternatieve beleggingen', 'Direct Vastgoed', 10.125, 98.77, 1000, false],
    ['Effectenrekening 99999999EUR', 'Liquiditeiten', null, null, null, 125, true],
  ])

  assert.deepEqual(Object.keys(r.contents), ['Proeffonds Aandelen (Demo)', 'Proeffonds Rente'])
  const fund = r.contents['Proeffonds Aandelen (Demo)']
  assert.deepEqual([fund.asOf, fund.total], ['2031-03-31', 6000])
  assert.deepEqual(fund.lines.map(l => [l.name, l.sub, l.currency, l.quantity, l.price, l.value]), [
    ['Voorbeeld Chips (A)', 'IT', 'USD', 6.123, 345.6, 2000],
    ['Testbedrijf 3D Ltd', 'IT', 'GBP', 54.322, 6.37, 1500],
    ['Proefpharma', 'Gezondheidszorg', 'JPY', 31.407, 7318.46, 1000],
    ['Index 500 ETF', 'Markt', 'EUR', 12.609, 88.15, 1400],
    ['Effectenrekening 88888888001EUR', null, 'EUR', null, null, 100],
  ])
  assert.deepEqual([fund.lines[0].category, fund.lines[0].group, fund.lines[0].weight], ['Aandelen', 'Individuele aandelen', 33.3 / 100])
  assert.equal(r.contents['Proeffonds Rente'].lines[0].currency, 'CAD')

  assert.deepEqual(r.costs, { bank: 37.5, management: 1075.63, interest: -1.25 })
  assert.deepEqual(r.regions[1], { name: 'Noord Amerika', weight: 55.5 / 100, indexWeight: 65 / 100 })
  assert.deepEqual(r.sectors.map(s => [s.name, s.weight]), [['IT', 0.6], ['Gezondheidszorg', 0.4]])
  assert.equal(r.index, 'Proefindex Wereld ETF')
  assert.deepEqual(r.currencies[1], { name: 'Japanse yen', code: 'JPY', start: 150, end: 153, performance: -1.96 / 100, startDate: '2031-01-01', endDate: '2031-03-31' })
  assert.deepEqual(r.benchmarks.map(b => [b.name, b.start, b.end, b.performance]), [['Proefindex Wereld ETF', 10, 11, 0.1], ['Proefindex Obligaties', 100, 98.5, -0.015]])
})

test('naam en adres komen niet in het resultaat', async () => {
  assert.doesNotMatch(JSON.stringify(await importAureus(aureusReport())), /Testpersoon|Voorbeeldstraat|NERGENSHUIZEN/i)
})

test('ongecomprimeerd geeft hetzelfde resultaat', async () => {
  assert.deepEqual(await importAureus(aureusReport({ compress: false })), await importAureus(aureusReport()))
})

test('januari met een maand, een fonds minder', async () => {
  const r = await importAureus(aureusReport({
    asOf: '31 januari 2031', without: ['fundB'],
    edit: d => { d.months.length = 1; d.years[2] = ['2031', 10000, 0, 0, 150.25, 10150.25, 1.5, 5] },
  }))
  // het overzicht (10.125) past niet bij de eindwaarde van januari (10.150,25)
  assert.deepEqual(codes(r, 'blokkerend'), ['totaal'])
  assert.deepEqual([r.months.length, r.asOf, Object.keys(r.contents).length], [1, '2031-01-31', 1])
})

test('ontbrekende onderdelen geven waarschuwingen en lege waarden', async () => {
  const r = await importAureus(aureusReport({ without: ['history', 'allocations', 'fundA', 'fundB', 'currencies', 'mutations', 'benchmarks'] }))
  assert.deepEqual(codes(r, 'blokkerend'), [])
  assert.deepEqual(codes(r, 'waarschuwing'), ['ontbreekt'])
  assert.deepEqual([r.years, r.regions, r.sectors, r.currencies, r.benchmarks, r.contents, r.startMonth, r.index], [[], [], [], [], [], {}, null, null])
  assert.deepEqual(r.costs, { bank: null, management: null, interest: null })
  const noMonths = await importAureus(aureusReport({ without: ['months'] }))
  assert.deepEqual([noMonths.months, noMonths.total], [[], 10124.75])
})

test('controles slaan aan op cijfers die niet kloppen', async () => {
  const broken = async edit => codes(await importAureus(aureusReport({ edit })), 'blokkerend')
  assert.deepEqual(await broken(d => { d.months[0][4] += 0.01 }), ['aansluiting'])
  assert.deepEqual(await broken(d => { d.months[1][1] += 1; d.months[1][5] += 1 }), ['keten'])
  assert.deepEqual(await broken(d => { d.years[2][4] += 5; d.years[2][5] += 5 }), ['keten'])
  assert.deepEqual(await broken(d => { d.positions[2][2][0].value += 40 }), ['totaal'])
  assert.deepEqual(await broken(d => { d.fundTotals.a += 50 }), ['fonds', 'totaal'])
  assert.deepEqual(await broken(d => { d.positions[0][2][0].weight = 50 }), ['weging'])
  assert.deepEqual(await broken(d => { d.sectors[0][1] = 50 }), ['weging'])
})

const rejects = (bytes, code) => assert.rejects(importAureus(bytes), e => e instanceof ImportError && e.code === code && e.message.length > 10)

test('geen Auréus-rapport, geen PDF, beschadigd, versleuteld en niet ondersteund', async () => {
  await rejects(buildPdf([text(20, 40, 'Factuur van een ander bedrijf')]), 'niet_aureus')
  await rejects(buildPdf([[text(20, 40, 'Aureus'), text(20, 54, 'Rapportagedatum: 31 maart 2031')].join('\n')]), 'onleesbaar')
  await rejects(new TextEncoder().encode('Datum,Tijd'), 'geen_pdf')
  await rejects('tekst', 'geen_pdf')
  const good = aureusReport()
  await rejects(good.subarray(0, 900), 'beschadigd')
  const corrupt = good.slice()
  const at = Buffer.from(corrupt).indexOf('stream\n') + 7
  corrupt.fill(0x55, at + 4, at + 40)
  await rejects(corrupt, 'beschadigd')
  await rejects(aureusReport({ trailer: '/Encrypt 9 0 R ' }), 'versleuteld')
  await rejects(buildPdf([''], { raw: ['<< /Type /ObjStm /N 0 /First 0 >>'] }), 'niet_ondersteund')
  await rejects(buildPdf([''], { raw: ['['.repeat(100000)] }), 'beschadigd')
})

test('te groot, decompressiebom en te veel objecten', async () => {
  await rejects(new Uint8Array(LIMITS.bytes + 1), 'te_groot')
  const bomb = deflateSync(Buffer.alloc(LIMITS.inflated + 1, ' '))
  const body = Buffer.concat([Buffer.from(`<< /Filter /FlateDecode /Length ${bomb.length} >>\nstream\n`), bomb, Buffer.from('\nendstream')])
  // object 7 is de enige pagina en verwijst naar de bom in object 8
  const pdf = buildPdf([''], { kids: '7 0 R', raw: ['<< /Type /Page /Contents 8 0 R >>', body] })
  assert.ok(pdf.length < 200000)
  await rejects(pdf, 'te_groot')
  await rejects(buildPdf([''], { raw: Array(LIMITS.objects).fill('1') }), 'te_groot')
})

test('kringen in de paginaboom en in verwijzingen eindigen met een fout', async () => {
  await rejects(buildPdf([''], { kids: '2 0 R' }), 'beschadigd')
  await rejects(buildPdf([''], { kids: '7 0 R', raw: ['<< /Type /Pages /Kids [2 0 R] >>'] }), 'beschadigd')
  await rejects(buildPdf([''], { kids: '7 0 R', raw: ['7 0 R'] }), 'beschadigd')
})

test('tekstoperatoren, escapes, WinAnsi en posities', async () => {
  const content = [
    'q 1 0 0 1 10 0 cm',
    'BT /F1 10 Tf 14 TL 100 500 Td (a \\(b\\) \\\\ \\200\\243\\245 \\226) Tj T* (regel twee) Tj',
    "(regel drie) ' 0 0 (regel vier) \" 0 -20 TD [(vast) -10 (er) -500 (los)] TJ <48657821> Tj ET Q",
    'BT /F1 10 Tf 1 0 0 1 20 100 Tm (matrix) Tj ET',
    'BI /W 1 /H 1 /BPC 8 /CS /G ID x EI',
  ].join('\n')
  const [items] = await extractPdf(buildPdf([content]))
  assert.deepEqual(items.map(i => [i.text, Math.round(i.x), Math.round(i.y)]), [
    ['a (b) \\ €£¥ –', 110, 95], ['regel twee', 110, 109], ['regel drie', 110, 123], ['regel vier', 110, 137],
    ['vaster los', 110, 157], ['Hex!', 160, 157], ['matrix', 20, 495],
  ])
  assert.deepEqual(toRows(items).map(r => r.cells.length), [1, 1, 1, 1, 2, 1])
})
