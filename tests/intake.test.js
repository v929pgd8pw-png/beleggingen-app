import test from 'node:test'
import assert from 'node:assert/strict'
import { extractPdf } from '../src/import/pdf.js'
import { readIng, isIng } from '../src/import/ing.js'
import { ImportError } from '../src/import/degiro.js'
import { addHouse, readHouse, withPension, yearly } from '../src/app/intake.js'
import { analyse, quality, summarise } from '../src/app/spending.js'
import { defaultHousehold } from '../src/app/household.js'
import { PEOPLE, bankCsv, bankRows, pensionPdf, singlePdf, togetherPdf, unicodePdf } from './fixtures/house.mjs'
import { aureusReport } from './fixtures/aureus.mjs'

const bytes = s => new TextEncoder().encode(s), near = (a, b, d = 0.005) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`)
let n = 0
const id = () => 'id' + n++
const group = (m, name) => m.groups.find(g => g.name.includes(name))

test('pdf: tekens van twee bytes via de tabel in het bestand', async () => {
  const [page] = await extractPdf(unicodePdf([[[50, 100, 'Ze € 1']]]))
  assert.equal(page.map(i => i.text).join(''), 'Ze€1')
  near(page[0].x, 50); near(page[0].y, 100); near(page[0].w, 4)
})
test('pdf: rijtjes in de tabel, onbekende tekens en te grote tabellen', async () => {
  const cmap = '1 beginbfrange <0001> <0002> [<0058> <0059005A>] endbfrange'
  const [page] = await extractPdf(unicodePdf([[[50, 100, 'ABC']]], { cmap }))
  assert.deepEqual(page.map(i => i.text), ['X', 'YZ', '\ufffd'])
  await assert.rejects(extractPdf(unicodePdf([[[50, 100, 'A']]], { cmap: '2 beginbfrange <0000> <FFFF> <0041> <0000> <FFFF> <0041> endbfrange' })), /beschadigd/)
  await assert.rejects(extractPdf(unicodePdf([[[50, 100, 'A']]], { encoding: 'Identity-V' })), /niet ondersteund/)
})

test('pensioen: gezamenlijk overzicht, zelfde pensioen in twee perioden telt één keer', async () => {
  const { kind, data } = await readHouse(togetherPdf())
  assert.equal(kind, 'pension')
  assert.equal(data.date, '2026-12-05')
  assert.deepEqual(data.people.map(p => [p.name, p.born, p.lines.length]), [['P. Proef', '1958-09', 3], ['T. Test', '1962-02', 2]])
  const [a, b] = data.people
  assert.deepEqual(a.lines.map(l => [l.kind, l.provider, l.reach, l.built, l.ex, l.indicative, l.from, l.to]), [
    ['aow', 'Sociale Verzekeringsbank', 14000, 14000, null, false, '2025-09', null],
    ['pension', 'Proeffonds', 2500, 2400, 'onbekend', false, '2025-09', null],
    ['pension', 'Proefverzekeraar', 6000, 6000, 1000, true, '2025-09', null]])
  assert.equal(b.lines[1].provider, 'Stichting Pensioenfonds Voorbeeld')
  assert.equal(b.lines[1].from, '2029-05')
  assert.ok(!JSON.stringify(data).includes('123456'), 'geen herkenningsnummers')
  assert.deepEqual([a.partner, b.partner], [{ before: [800, 800], after: [900, 900] }, { before: [11000, 10000], after: [12500, 12000] }])
  assert.ok(!/2222|"77|:77/.test(JSON.stringify(data)), 'geen wezenpensioen en geen kolom werkloos')
})
test('pensioen: los overzicht rekent de leeftijd om naar een maand', async () => {
  const { data } = await readHouse(singlePdf())
  assert.deepEqual(data.people[0].lines.map(l => l.from), ['2029-05', '2029-05'])
  assert.equal((await readHouse(singlePdf('a', 'Vanaf 67 jaar'))).data.people[0].lines[0].from, '2025-09')
})
test('pensioen: een tijdelijk pensioen houdt zijn einde; onleesbaar wordt geweigerd', async () => {
  const a = PEOPLE.a, extra = { ...a, lines: [...a.lines, ['Pensioen', ['Tijdelijk'], '900', '900']] }
  const { data } = await readHouse(pensionPdf([a], [['Van september 2025 tot mei 2029', [extra]], ['Vanaf mei 2029', [a]]]))
  assert.deepEqual(data.people[0].lines.find(l => l.provider === 'Tijdelijk').to, '2029-05')
  await assert.rejects(readHouse(singlePdf('a', 'Vanaf ooit')), e => e instanceof ImportError && /periode/.test(e.message))
  await assert.rejects(readHouse(pensionPdf([a], [['Vanaf 67 jaar', [{ ...a, lines: [['Pensioen', ['X'], 'veel', '1']] }]]])), /bedragen/)
  await assert.rejects(readHouse(pensionPdf([a], [['Vanaf 67 jaar', [{ ...a, lines: [] }]]])), /geen bedragen/)
})
test('andere bestanden worden doorgelaten naar de beleggingsimport', async () => {
  assert.equal(await readHouse(aureusReport()), null)
  assert.equal(await readHouse(bytes('Datum,Tijd,Valutadatum,Product\n')), null)
  await assert.rejects(readHouse(new Uint8Array(10 * 1024 * 1024 + 1)), /10 MB/)
})
test('overnemen: ex-partner eraf, eerder pensioen vervangen, loon blijft, geen naam', async () => {
  const intake = addHouse(null, await readHouse(togetherPdf()))
  const work = { id: 'w', kind: 'work', amount: 40000, from: null, to: '2029-05' }, house = { ...defaultHousehold(), people: [{ name: 'Ik', born: '1962-02', incomes: [work, { id: 'o', kind: 'aow', amount: 1, from: null, to: null }] }] }
  const r = withPension(house, intake.people, 'reach', id)
  assert.equal(r.replaced, 1)
  assert.deepEqual(r.partner.map(p => p.after[1]), [12000, 900], 'partnerpensioen hoort bij de juiste persoon')
  assert.deepEqual(r.people.map(p => [p.name, p.born]), [['Ik', '1962-02'], ['', '1958-09']])
  assert.deepEqual(r.people[0].incomes.map(i => [i.kind, i.amount]), [['work', 40000], ['aow', 13500], ['pension', 30000]])
  assert.deepEqual(r.people[1].incomes.map(i => i.amount), [14000, 2500, 5000])
  assert.deepEqual(withPension(house, intake.people, 'built', id).people[0].incomes.map(i => i.amount), [40000, 12000, 25000])
  assert.ok(!/Proef|Test|Sociale/.test(JSON.stringify(r.people)))
  assert.equal(yearly({ reach: 500, ex: 900 }, 'reach'), 0)
  const full = { ...house, people: ['1950-01', '1951-01'].map(born => ({ name: '', born, incomes: [] })) }
  assert.match(withPension(full, intake.people, 'reach', id).error, /past bij geen/)
  assert.equal(house.people[0].incomes.length, 2, 'invoer onveranderd')
})
test('twee losse overzichten vullen aan, dezelfde persoon telt één keer, een derde wordt geweigerd', async () => {
  let intake = addHouse(null, await readHouse(togetherPdf()))
  intake = addHouse(intake, await readHouse(singlePdf()))
  assert.equal(intake.people.length, 2)
  const third = await readHouse(pensionPdf([{ ...PEOPLE.a, name: 'D. Derde' }], [['Vanaf 67 jaar', [PEOPLE.a]]]))
  assert.throws(() => addHouse(intake, third), /derde persoon/)
})

test('bank: lezen, extra kolommen, Engelse koppen en foute regels', () => {
  const text = bankCsv(bankRows())
  assert.ok(isIng(text))
  const rows = readIng(text)
  assert.equal(rows.length, bankRows().length)
  assert.deepEqual([rows[0].date, rows[0].out, rows[0].amount, rows[0].balance], ['2025-01-01', true, 150, 4850])
  const wide = text.split('\r\n').map((l, i) => l && l + (i ? ';;' : ';nr;eigen')).join('\r\n')
  assert.equal(readIng(wide).length, rows.length)
  const english = '"Date","Name / Description","Account","Counterparty","Code","Debit/credit","Amount (EUR)","Transaction type","Notifications"\n"20250103","Shop","NL00","","BA","Debit","1.234,56","x","y"\n'
  assert.ok(isIng(english))
  assert.deepEqual([readIng(english)[0].amount, readIng(english)[0].balance], [1234.56, null])
  assert.throws(() => readIng(text.replace('20250101', '20251301')), /Regel 2/)
  assert.throws(() => readIng(text.replace('Bedrag (EUR)', 'Iets')), /ontbreekt de kolom/)
  assert.throws(() => readIng(text.split('\r\n')[0]), /leeg/)
})
test('uitgaven: voorstel, open posten en maandbedragen', () => {
  const m = analyse([readIng(bankCsv(bankRows()))])
  assert.equal(m.months, 12)
  assert.equal(m.balanced, true)
  assert.equal(group(m, 'Energie').guess, 'fixed')
  assert.equal(group(m, 'WINKEL').count, 25, 'zelfde winkel, ander filiaal of betaalautomaat')
  assert.equal(group(m, 'Spaarrekening').guess, 'skip')
  assert.deepEqual(m.groups.filter(g => g.guess === null).map(g => g.name).sort(), ['Mw Voorbeeld', 'Proefgarage'])
  assert.deepEqual(m.income.map(g => [g.name, -g.perMonth]), [['Werkgever Proef', 2500]])
  let s = summarise(m)
  near(s.fixed, 800); near(s.living, 400, 0.01); near(s.skip, 3600); near(s.openPerMonth, 300)
  s = summarise(m, { [group(m, 'garage').key]: 'once', [group(m, 'Voorbeeld').key]: 'living' })
  assert.equal(s.open.length, 0)
  near(s.living, 500, 0.01); near(s.once, 2400)
  near(s.fixed * 12 + s.living * 12 + s.once + s.skip, m.groups.reduce((t, g) => t + g.total, 0))
})
test('uitgaven: terugbetaling gaat van de uitgave af; eigen rekening telt niet mee', () => {
  const rows = [...bankRows(), ['2025-08-01', 'WINKEL PROEF RETOUR', '', 'BA', 'Bij', 120]]
  near(group(analyse([readIng(bankCsv(rows))]), 'WINKEL').total, 4680.01)
  const second = 'NL00PROE0000000099'
  const a = readIng(bankCsv([...bankRows(), ['2025-03-03', 'P. Proef', second, 'GT', 'Af', 4000]])), b = readIng(bankCsv([['2025-01-01', 'Bakker', '', 'BA', 'Af', 60], ['2025-03-03', 'P. Proef', 'NL00PROE0000000001', 'GT', 'Bij', 4000], ['2025-12-31', 'Bakker', '', 'BA', 'Af', 60]], { account: second }))
  const m = analyse([a, b])
  assert.equal(m.accounts, 2)
  assert.ok(!m.groups.some(g => g.name === 'P. Proef' && g.guess !== 'skip') && !m.income.some(g => g.name === 'P. Proef'))
  near(group(m, 'Bakker').perMonth, 10)
})
test('uitgaven: overlap telt niet dubbel, twee jaren geven een gemiddelde, een gat telt niet als maanden', () => {
  const one = readIng(bankCsv(bankRows())), half = one.filter(r => r.date > '2025-06-30')
  assert.equal(analyse([one, half]).count, one.length)
  assert.equal(analyse([one, half]).months, 12)
  const same = [['2025-01-01', 'Bakker', '', 'BA', 'Af', 5], ['2025-01-01', 'Bakker', '', 'BA', 'Af', 5]].map(r => bankCsv([r])).map(readIng)
  assert.equal(analyse([[...same[0], ...same[0]]]).count, 2, 'twee gelijke betalingen in één bestand blijven twee')
  const two = analyse([one, readIng(bankCsv(bankRows(2026)))])
  assert.equal(two.months, 24)
  near(two.groups.find(g => g.name.includes('Energie')).perMonth, 150)
  assert.equal(analyse([one, readIng(bankCsv(bankRows(2023)))]).months, 24)
})
test('betrouwbaarheid: ontbrekende bijschrijvingen, korte periode en een saldo dat niet sluit', () => {
  const bad = m => quality(m).filter(q => q.bad).map(q => q.text).join(' ')
  assert.equal(bad(analyse([readIng(bankCsv(bankRows()))])), '')
  assert.match(bad(analyse([readIng(bankCsv(bankRows(2025, { income: false })))])), /alleen afschrijvingen/)
  const home = rows => quality(analyse([readIng(bankCsv(rows))])).some(q => /geen huur of hypotheek/.test(q.text))
  assert.deepEqual([home(bankRows()), home(bankRows().filter(r => !r[1].includes('Woningstichting')))], [false, true])
  const rows = readIng(bankCsv(bankRows()))
  assert.match(bad(analyse([rows.filter((_, i) => i !== 20)])), /saldo sluit niet/)
  assert.match(bad(analyse([rows.filter(r => r.date < '2025-04')])), /beslaat 3 maanden/)
  const newestFirst = [...rows].reverse()
  assert.equal(analyse([newestFirst]).balanced, true)
})
